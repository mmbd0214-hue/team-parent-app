"""Player-based volunteer scheduling. Explicit migrations 002 and 003 required."""
import io
import json
import logging
import os
import secrets
import threading
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Literal

import httpx
from fastapi import Header, HTTPException, Query
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from openpyxl.styles import Font
from pydantic import BaseModel, Field

TZ = timezone(timedelta(hours=8))
GROUPS = {"少棒": ("U10", "U12"), "青少棒": ("U13", "U15")}
LOG = logging.getLogger(__name__)
LOCK = 39173002
MARK = "003_volunteer_cancel_reason"

def today():
    return datetime.now(TZ).date()

def year_bounds(year):
    return date(year, 1, 1), date(year+1, 1, 1)

def check_ready(cur):
    cur.execute("SELECT 1 FROM schema_migrations WHERE version=%s", (MARK,))
    if not cur.fetchone():
        raise HTTPException(503, "義工功能尚未完成資料庫更新")

def lock(cur):
    cur.execute("SELECT pg_advisory_xact_lock(%s)", (LOCK,))
    check_ready(cur)

def audit(cur, actor, action, resource, details):
    cur.execute("""INSERT INTO audit_logs(parent_id,action,resource_id,details)
        VALUES(%s,%s,%s,%s::jsonb)""", (actor, "volunteer_"+action, str(resource),
        json.dumps(details, ensure_ascii=False, default=str)))

def fetch_slots(cur, year):
    cur.execute("""SELECT s.id,s.duty_date,s.group_name,s.status,s.note,s.version,s.legacy_label,s.cancel_reason,
        a.id assignment_id,a.player_id,a.player_name,a.player_number,a.player_team,
        a.status assignment_status,a.source,a.signup_parent_id,
        p.active player_active, q.start_date pause_start,q.end_date pause_end
        FROM volunteer_duty_slots s
        LEFT JOIN volunteer_duty_assignments a ON a.slot_id=s.id AND a.status<>'cancelled'
        LEFT JOIN players p ON p.id=a.player_id
        LEFT JOIN volunteer_duty_pauses q ON q.player_id=a.player_id
        WHERE s.duty_date >= %s AND s.duty_date < %s
        ORDER BY s.duty_date,s.group_name""", year_bounds(year))
    return cur.fetchall()

def fetch_players(cur, parent_id=None):
    where = "" if parent_id is None else """WHERE p.active=TRUE AND EXISTS (
        SELECT 1 FROM parent_players pp WHERE pp.player_id=p.id AND pp.parent_id=%s)"""
    cur.execute(f"""SELECT p.id,p.name,p.team,p.number,p.active,
        q.start_date pause_start,q.end_date pause_end,q.reason pause_reason
        FROM players p LEFT JOIN volunteer_duty_pauses q ON q.player_id=p.id
        {where} ORDER BY p.team,p.name,p.id""", () if parent_id is None else (parent_id,))
    return cur.fetchall()

def stats(cur, year, players):
    cur.execute("""SELECT a.player_id,a.player_name,a.player_number,a.player_team,a.status,
        s.duty_date FROM volunteer_duty_assignments a JOIN volunteer_duty_slots s ON s.id=a.slot_id
        WHERE s.duty_date >= %s AND s.duty_date < %s AND a.status<>'cancelled'""", year_bounds(year))
    return aggregate_stats(players, cur.fetchall())

def aggregate_stats(players, assignments):
    result = {p["id"]: {**p,"completed":0,"scheduled":0,"absent":0} for p in players}
    for a in assignments:
        if a["status"] not in ("completed","scheduled","absent"):
            continue
        p = result.setdefault(a["player_id"], {"id":a["player_id"],"name":a["player_name"],
            "number":a["player_number"],"team":a["player_team"],"active":False,
            "pause_start":None,"pause_end":None,"pause_reason":"",
            "completed":0,"scheduled":0,"absent":0})
        p[a["status"]] += 1
    return sorted(result.values(), key=lambda p:(p["team"], str(p.get("number") or ""), p["name"],p["id"]))

def paused(p, day):
    return bool(p.get("pause_start") and p["pause_start"] <= day <= p["pause_end"])

def choose_player(players, assigned_ids, slot, counts, last_date):
    eligible = [p for p in players if p["active"] and p["team"] in GROUPS[slot["group_name"]]
        and not paused(p, slot["duty_date"]) and p["id"] not in assigned_ids]
    return min(eligible, key=lambda p:(counts.get(p["id"],0),last_date.get(p["id"],date.min),p["id"]), default=None)

def get_slot(cur, sid, version, allow_cancelled=False):
    cur.execute("SELECT * FROM volunteer_duty_slots WHERE id=%s FOR UPDATE", (sid,))
    s=cur.fetchone()
    if not s: raise HTTPException(404,"找不到輪值時段")
    if s["version"] != version: raise HTTPException(409,"輪值資料已更新，請重新整理")
    if s["status"]=="cancelled" and not allow_cancelled: raise HTTPException(409,"此輪值已取消")
    return s

def assignment(cur,sid):
    cur.execute("SELECT * FROM volunteer_duty_assignments WHERE slot_id=%s AND status<>'cancelled' FOR UPDATE",(sid,))
    return cur.fetchone()

def bump(cur,sid):
    cur.execute("UPDATE volunteer_duty_slots SET version=version+1 WHERE id=%s",(sid,))

def require_link(cur, parent_id, player_id):
    cur.execute("SELECT 1 FROM parent_players WHERE parent_id=%s AND player_id=%s",(parent_id,player_id))
    if not cur.fetchone(): raise HTTPException(403,"只能使用已綁定的球員")

def eligible_player(cur, slot, player_id):
    cur.execute("""SELECT p.id,p.name,p.team,p.number,p.active,q.start_date pause_start,q.end_date pause_end
        FROM players p LEFT JOIN volunteer_duty_pauses q ON q.player_id=p.id WHERE p.id=%s FOR SHARE OF p""",(player_id,))
    p=cur.fetchone()
    if not p or not p["active"] or p["team"] not in GROUPS[slot["group_name"]]:
        raise HTTPException(422,"球員不存在、已停用或組別不符合")
    if paused(p,slot["duty_date"]): raise HTTPException(422,"此球員在該日期暫停輪值")
    cur.execute("""SELECT 1 FROM volunteer_duty_assignments a JOIN volunteer_duty_slots s ON s.id=a.slot_id
        WHERE a.player_id=%s AND s.duty_date=%s AND a.status<>'cancelled' AND s.id<>%s""",
        (player_id,slot["duty_date"],slot["id"]))
    if cur.fetchone(): raise HTTPException(409,"此球員當天已安排輪值")
    return p

def insert_assignment(cur, slot, p, source, parent_id=None):
    cur.execute("""INSERT INTO volunteer_duty_assignments
        (slot_id,player_id,player_name,player_number,player_team,source,signup_parent_id)
        VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
        (slot["id"],p["id"],p["name"],str(p.get("number") or ""),p["team"],source,parent_id))
    aid=cur.fetchone()["id"]
    bump(cur,slot["id"])
    return aid

def cancel_assignment(cur,a):
    cur.execute("UPDATE volunteer_duty_assignments SET status='cancelled',updated_at=NOW() WHERE id=%s",(a["id"],))

class VersionIn(BaseModel):
    version:int=Field(ge=1)

class SignupIn(VersionIn):
    player_id:int=Field(gt=0)

class AssignIn(VersionIn):
    player_id:int|None=Field(default=None,gt=0)

class SlotStateIn(VersionIn):
    status:Literal["open","closed","cancelled"]
    reason:str=Field(default="",max_length=300)

class AttendanceIn(VersionIn):
    status:Literal["scheduled","completed","absent"]

class DatesIn(BaseModel):
    start_date:date
    end_date:date
    groups:list[Literal["少棒","青少棒"]]=Field(min_length=1,max_length=2)
    note:str=Field(default="",max_length=300)

class AutoIn(BaseModel):
    year:int=Field(ge=2026,le=2100)

class PauseIn(BaseModel):
    start_date:date
    end_date:date
    reason:str=Field(default="",max_length=300)

def reminder_rows(cur,year):
    cur.execute("""SELECT r.assignment_id,r.days_before,r.status,r.attempts,r.last_attempt,r.error,
      s.duty_date,s.group_name,a.player_name
      FROM volunteer_duty_reminders r JOIN volunteer_duty_assignments a ON a.id=r.assignment_id
      JOIN volunteer_duty_slots s ON s.id=a.slot_id
      WHERE s.duty_date >= %s AND s.duty_date < %s
      ORDER BY r.last_attempt DESC LIMIT 200""",year_bounds(year))
    return cur.fetchall()

def register_volunteer_duty(app,db,current_parent,require_admin):
    @app.get("/api/volunteer-duty")
    def parent_view(year:int=Query(ge=2026,le=2100),authorization:str|None=Header(default=None)):
        parent=current_parent(authorization)
        with db() as conn,conn.cursor() as cur:
            check_ready(cur)
            players=fetch_players(cur,parent["id"])
            ids={p["id"] for p in players}
            summary=[p for p in stats(cur,year,players) if p["id"] in ids]
            for p in summary: p.pop("pause_reason",None)
            slots=[]
            for s in fetch_slots(cur,year):
                mine=s["player_id"] in ids
                if not mine and s["duty_date"]<today(): continue
                if not mine:
                    s.pop("player_id",None)
                s["pending_legacy"]=bool(s.pop("legacy_label","") and not s["assignment_id"])
                # Reuse the existing parent UI note field, without changing the stored original note.
                if s["status"]=="cancelled" and s.get("cancel_reason"):
                    s["note"]="停練原因："+s["cancel_reason"]+("\n備註："+s["note"] if s.get("note") else "")
                s["mine"]=mine
                s["can_cancel"]=bool(mine and s["source"]=="self" and s["assignment_status"]=="scheduled"
                    and s["status"]=="open" and s["duty_date"]>today())
                for k in ("signup_parent_id","pause_start","pause_end","player_active"): s.pop(k,None)
                slots.append(s)
            for p in players: p.pop("pause_reason",None)
        return {"players":players,"stats":summary,"slots":slots,"today":today()}

    @app.post("/api/volunteer-duty/{sid}/signup")
    def signup(sid:int,body:SignupIn,authorization:str|None=Header(default=None)):
        parent=current_parent(authorization)
        with db() as conn,conn.cursor() as cur:
            lock(cur)
            s=get_slot(cur,sid,body.version)
            require_link(cur,parent["id"],body.player_id)
            if s["status"]!="open" or s.get("legacy_label") or s["duty_date"]<today(): raise HTTPException(409,"此時段已停止登記")
            if assignment(cur,sid): raise HTTPException(409,"此時段已有輪值人員")
            p=eligible_player(cur,s,body.player_id)
            aid=insert_assignment(cur,s,p,"self",parent["id"])
            audit(cur,parent["id"],"signup",aid,{"slot":sid,"player":p["id"]})
        return {"ok":True}

    @app.post("/api/volunteer-duty/{sid}/cancel")
    def parent_cancel(sid:int,body:VersionIn,authorization:str|None=Header(default=None)):
        parent=current_parent(authorization)
        with db() as conn,conn.cursor() as cur:
            lock(cur)
            s=get_slot(cur,sid,body.version)
            a=assignment(cur,sid)
            if not a: raise HTTPException(404,"找不到登記")
            require_link(cur,parent["id"],a["player_id"])
            if s["status"]!="open" or s["duty_date"]<=today() or a["source"]!="self" or a["status"]!="scheduled":
                raise HTTPException(409,"正式排班或當日輪值請聯絡管理員調整")
            cancel_assignment(cur,a);bump(cur,sid)
            audit(cur,parent["id"],"cancel",a["id"],{"slot":sid})
        return {"ok":True}

    @app.get("/api/admin/volunteer-duty")
    def admin_view(year:int=Query(ge=2026,le=2100),authorization:str|None=Header(default=None)):
        require_admin(authorization)
        with db() as conn,conn.cursor() as cur:
            check_ready(cur)
            players=fetch_players(cur)
            return {"slots":fetch_slots(cur,year),"stats":stats(cur,year,players),
                "players":players,"reminders":reminder_rows(cur,year),"today":today(),
                "reminders_enabled":os.getenv("VOLUNTEER_REMINDERS_ENABLED","0")=="1",
                "line_configured":bool(os.getenv("LINE_CHANNEL_ACCESS_TOKEN","").strip()),
                "cron_configured":len(os.getenv("VOLUNTEER_CRON_SECRET","").strip())>=32}

    @app.post("/api/admin/volunteer-duty/dates")
    def create_dates(body:DatesIn,authorization:str|None=Header(default=None)):
        actor=require_admin(authorization)
        if body.start_date<today() or body.end_date.year>2100 or not 0<=(body.end_date-body.start_date).days<=366:
            raise HTTPException(422,"請選擇今日起、最多一年內的日期區間")
        count=0
        with db() as conn,conn.cursor() as cur:
            lock(cur)
            day=body.start_date
            while day<=body.end_date:
                for group in set(body.groups):
                    cur.execute("""INSERT INTO volunteer_duty_slots(duty_date,group_name,note)
                      VALUES(%s,%s,%s) ON CONFLICT(duty_date,group_name) DO NOTHING""",(day,group,body.note.strip()))
                    count+=cur.rowcount
                day+=timedelta(days=7)
            audit(cur,actor["parent_id"],"create_dates",body.start_date,{"end":body.end_date,"groups":body.groups,"count":count})
        return {"created_count":count}

    @app.post("/api/admin/volunteer-duty/import-january-2027")
    def import_january(authorization:str|None=Header(default=None)):
        actor=require_admin(authorization)
        # User's January screenshot. Labels are not trusted as player identity.
        entries=[
            (1,"少棒","",""),(1,"青少棒","展翔爸",""),
            (9,"少棒","辰諺媽（請核對）",""),(9,"青少棒","翁克媽",""),
            (16,"少棒","照片中的姓名請核對",""),(16,"青少棒","","U15期末考前一週停練"),
            (23,"少棒","翔平",""),(23,"青少棒","子軒爸",""),
            (30,"少棒","",""),(30,"青少棒","常睿媽",""),
        ]
        count=0
        with db() as conn,conn.cursor() as cur:
            lock(cur)
            for dd,group,label,note in entries:
                state="cancelled" if dd==16 and group=="青少棒" else "closed" if label else "open"
                cur.execute("""INSERT INTO volunteer_duty_slots(duty_date,group_name,status,note,legacy_label)
                  VALUES(%s,%s,%s,%s,%s) ON CONFLICT(duty_date,group_name) DO NOTHING""",
                  (date(2027,1,dd),group,state,note,label))
                count+=cur.rowcount
            audit(cur,actor["parent_id"],"import_january",202701,{"created":count})
        return {"created_count":count}

    @app.post("/api/admin/volunteer-duty/auto")
    def auto(body:AutoIn,authorization:str|None=Header(default=None)):
        actor=require_admin(authorization)
        filled=0; unfilled=[]
        with db() as conn,conn.cursor() as cur:
            lock(cur)
            players=fetch_players(cur)
            summary=stats(cur,body.year,players)
            counts={p["id"]:p["completed"]+p["scheduled"] for p in summary}
            slots=fetch_slots(cur,body.year)
            last={}; used={}
            for s in slots:
                pid=s["player_id"]
                if pid is not None:
                    used.setdefault(s["duty_date"],set()).add(pid)
                    if s["assignment_status"] in ("scheduled","completed"):
                        last[pid]=max(last.get(pid,date.min),s["duty_date"])
            for s in slots:
                if s["duty_date"]<today() or s["status"]=="cancelled" or s["assignment_id"] or s.get("legacy_label"):continue
                p=choose_player(players,used.setdefault(s["duty_date"],set()),s,counts,last)
                if not p:
                    unfilled.append(f'{s["duty_date"]} {s["group_name"]}')
                    continue
                # Recheck current membership/group before writing.
                p=eligible_player(cur,s,p["id"])
                aid=insert_assignment(cur,s,p,"auto")
                counts[p["id"]]=counts.get(p["id"],0)+1
                last[p["id"]]=max(last.get(p["id"],date.min),s["duty_date"])
                used[s["duty_date"]].add(p["id"])
                filled+=1
                audit(cur,actor["parent_id"],"auto_assign",aid,{"slot":s["id"],"player":p["id"]})
        return {"filled":filled,"unfilled":unfilled}

    @app.put("/api/admin/volunteer-duty/{sid}/assignment")
    def admin_assign(sid:int,body:AssignIn,authorization:str|None=Header(default=None)):
        actor=require_admin(authorization)
        with db() as conn,conn.cursor() as cur:
            lock(cur);s=get_slot(cur,sid,body.version);a=assignment(cur,sid)
            if a and a["status"]!="scheduled":
                raise HTTPException(409,"已確認出席的紀錄請先更正狀態")
            if body.player_id is not None and a and a["player_id"]==body.player_id: return {"ok":True}
            p=eligible_player(cur,s,body.player_id) if body.player_id is not None else None
            if a: cancel_assignment(cur,a)
            aid=insert_assignment(cur,s,p,"manual") if p else None
            if not p: bump(cur,sid)
            cur.execute("UPDATE volunteer_duty_slots SET legacy_label='' WHERE id=%s",(sid,))
            audit(cur,actor["parent_id"],"assign",sid,{"old":a["player_id"] if a else None,"new":body.player_id,"assignment_id":aid,"legacy_label":s.get("legacy_label","")})
        return {"ok":True}

    @app.put("/api/admin/volunteer-duty/{sid}/state")
    def admin_state(sid:int,body:SlotStateIn,authorization:str|None=Header(default=None)):
        actor=require_admin(authorization)
        reason=body.reason.strip()
        if body.status=="cancelled" and not reason:
            raise HTTPException(422,"請填寫停練／取消原因")
        with db() as conn,conn.cursor() as cur:
            lock(cur);s=get_slot(cur,sid,body.version,allow_cancelled=True);a=assignment(cur,sid)
            if body.status=="open" and s.get("legacy_label"):raise HTTPException(409,"請先核對舊表的人員，或儲存未安排以解除保留")
            if body.status=="cancelled":
                if a and a["status"]!="scheduled": raise HTTPException(409,"已有出席紀錄，無法取消日期")
                if a:cancel_assignment(cur,a)
            if body.status=="open" and s["duty_date"]<today(): raise HTTPException(422,"過去日期不能開放登記")
            new_reason=reason if body.status=="cancelled" else ""
            cur.execute("UPDATE volunteer_duty_slots SET status=%s,cancel_reason=%s,version=version+1 WHERE id=%s",(body.status,new_reason,sid))
            audit(cur,actor["parent_id"],"slot_state",sid,{"old":s["status"],"new":body.status,
                "old_cancel_reason":s.get("cancel_reason",""),"cancel_reason":new_reason})
        return {"ok":True}

    @app.put("/api/admin/volunteer-duty/{sid}/attendance")
    def attendance(sid:int,body:AttendanceIn,authorization:str|None=Header(default=None)):
        actor=require_admin(authorization)
        with db() as conn,conn.cursor() as cur:
            lock(cur);s=get_slot(cur,sid,body.version);a=assignment(cur,sid)
            if s["duty_date"]>today():raise HTTPException(422,"輪值當日或之後才能確認出席")
            if not a:raise HTTPException(404,"尚未安排輪值人員")
            cur.execute("UPDATE volunteer_duty_assignments SET status=%s,updated_at=NOW() WHERE id=%s",(body.status,a["id"]))
            bump(cur,sid)
            audit(cur,actor["parent_id"],"attendance",a["id"],{"old":a["status"],"new":body.status})
        return {"ok":True}

    @app.put("/api/admin/volunteer-duty/players/{pid}/pause")
    def set_pause(pid:int,body:PauseIn,authorization:str|None=Header(default=None)):
        actor=require_admin(authorization)
        if body.end_date<body.start_date:raise HTTPException(422,"結束日期不得早於開始日期")
        with db() as conn,conn.cursor() as cur:
            lock(cur)
            cur.execute("SELECT 1 FROM players WHERE id=%s",(pid,))
            if not cur.fetchone():raise HTTPException(404,"找不到球員")
            cur.execute("""INSERT INTO volunteer_duty_pauses(player_id,start_date,end_date,reason)
              VALUES(%s,%s,%s,%s) ON CONFLICT(player_id) DO UPDATE SET
              start_date=EXCLUDED.start_date,end_date=EXCLUDED.end_date,reason=EXCLUDED.reason""",
              (pid,body.start_date,body.end_date,body.reason.strip()))
            audit(cur,actor["parent_id"],"pause",pid,body.model_dump())
        return {"ok":True}

    @app.delete("/api/admin/volunteer-duty/players/{pid}/pause")
    def clear_pause(pid:int,authorization:str|None=Header(default=None)):
        actor=require_admin(authorization)
        with db() as conn,conn.cursor() as cur:
            lock(cur);cur.execute("DELETE FROM volunteer_duty_pauses WHERE player_id=%s",(pid,))
            audit(cur,actor["parent_id"],"unpause",pid,{})
        return {"ok":True}

    @app.get("/api/admin/volunteer-duty/export.xlsx")
    def export(year:int=Query(ge=2026,le=2100),authorization:str|None=Header(default=None)):
        require_admin(authorization)
        with db() as conn,conn.cursor() as cur:
            check_ready(cur)
            summary=stats(cur,year,fetch_players(cur))
            cur.execute("""SELECT s.duty_date,s.group_name,s.status slot_status,s.note,s.legacy_label,s.cancel_reason,
              a.player_name,a.player_number,a.player_team,a.status,a.source
              FROM volunteer_duty_slots s LEFT JOIN volunteer_duty_assignments a ON a.slot_id=s.id
              WHERE s.duty_date >= %s AND s.duty_date < %s ORDER BY s.duty_date,s.group_name,a.id""",year_bounds(year))
            history=cur.fetchall()
        wb=Workbook();ws=wb.active;ws.title="年度統計"
        ws.append(["背號","球員","組別","已完成","已排定/待確認","缺席","暫停起日","暫停迄日","暫停原因","現役"])
        for p in summary:ws.append([p.get("number") or "",p["name"],p["team"],p["completed"],p["scheduled"],p["absent"],
            p.get("pause_start"),p.get("pause_end"),p.get("pause_reason") or "","是" if p["active"] else "否"])
        sh=wb.create_sheet("輪值明細")
        sh.append(["日期","輪值組別","背號","球員","球員組別","狀態","來源","時段狀態","備註","舊表待核對","停練／取消原因"])
        statuses={"scheduled":"已排定/待確認","completed":"已完成","absent":"缺席","cancelled":"已取消"}
        for r in history:sh.append([r["duty_date"],r["group_name"],r["player_number"],r["player_name"],r["player_team"],
            statuses.get(r["status"],"未安排"),{"self":"自行登記","auto":"自動排班","manual":"手動安排"}.get(r["source"],""),
            {"open":"開放","closed":"關閉","cancelled":"取消"}[r["slot_status"]],r["note"],r["legacy_label"],r["cancel_reason"]])
        for sheet in wb:
            for row in sheet:
                for cell in row:
                    if isinstance(cell.value,str):cell.data_type="s"
                    if cell.row==1:cell.font=Font(bold=True)
            sheet.freeze_panes="A2";sheet.auto_filter.ref=sheet.dimensions
            for col in sheet.columns:sheet.column_dimensions[col[0].column_letter].width=20
        buf=io.BytesIO();wb.save(buf);buf.seek(0)
        return StreamingResponse(buf,media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition":f'attachment; filename="volunteer-{year}.xlsx"'})

    @app.post("/api/internal/volunteer-duty/reminders")
    def scheduled_reminders(authorization:str|None=Header(default=None)):
        # Optional external scheduler for hosts that sleep. Never exposes DB or LINE credentials.
        secret=os.getenv("VOLUNTEER_CRON_SECRET","").strip()
        expected="Bearer "+secret
        if len(secret)<32 or not secrets.compare_digest((authorization or "").encode(),expected.encode()):
            raise HTTPException(404,"Not found")
        run_reminders(db)
        return {"ok":True}

    # The same always-on Render web service runs the reminder worker. Never start
    # unless explicitly enabled. DB transaction locking serializes multiple instances.
    stop=threading.Event()
    worker=None
    @app.on_event("startup")
    def start_reminders():
        nonlocal worker
        if os.getenv("VOLUNTEER_REMINDERS_ENABLED","0")=="1" and (not worker or not worker.is_alive()):
            stop.clear()
            worker=threading.Thread(target=reminder_loop,args=(db,stop),daemon=True,name="volunteer-reminders")
            worker.start()
    @app.on_event("shutdown")
    def stop_reminders():
        stop.set()
        if worker: worker.join(timeout=2)

def retry_key(aid,offset,day):
    return str(uuid.uuid5(uuid.NAMESPACE_URL,f"qingshan-volunteer-v1:{aid}:{offset}:{day.isoformat()}"))

def reminder_loop(db,stop):
    while not stop.is_set():
        try: run_reminders(db,stop)
        except Exception: LOG.exception("Volunteer reminder cycle failed")
        stop.wait(600)

def run_reminders(db,stop=None):
    now=datetime.now(TZ)
    token=os.getenv("LINE_CHANNEL_ACCESS_TOKEN","").strip()
    if not token or now.hour<9:return
    day=now.date()
    with db() as conn,conn.cursor() as cur:
        check_ready(cur)
        cur.execute("""SELECT a.id, (s.duty_date-%s::date) AS days_before
           FROM volunteer_duty_assignments a JOIN volunteer_duty_slots s ON s.id=a.slot_id
           LEFT JOIN volunteer_duty_reminders r ON r.assignment_id=a.id AND r.days_before=(s.duty_date-%s::date)
           WHERE a.status='scheduled' AND s.status<>'cancelled'
           AND s.duty_date IN (%s,%s)
           AND (r.assignment_id IS NULL OR (r.status<>'sent' AND r.attempts<6 AND r.last_attempt<NOW()-INTERVAL '1 hour'))
           ORDER BY s.duty_date,a.id LIMIT 100""",(day,day,day+timedelta(days=1),day+timedelta(days=3)))
        due=cur.fetchall()
    for item in due:
        if stop and stop.is_set(): break
        # Keep each transaction short: one recipient, bounded HTTP timeout.
        with db() as conn,conn.cursor() as cur:
            lock(cur)
            aid,offset=item["id"],item["days_before"]
            cur.execute("""SELECT a.*,s.duty_date,s.group_name,s.status slot_status
              FROM volunteer_duty_assignments a JOIN volunteer_duty_slots s ON s.id=a.slot_id
              WHERE a.id=%s FOR UPDATE OF a""",(aid,))
            a=cur.fetchone()
            if not a or a["status"]!="scheduled" or a["slot_status"]=="cancelled" or (a["duty_date"]-day).days!=offset:continue
            cur.execute("SELECT * FROM volunteer_duty_reminders WHERE assignment_id=%s AND days_before=%s",(aid,offset))
            old=cur.fetchone()
            if old and (old["status"]=="sent" or old["attempts"]>=6 or
                        old["last_attempt"]>datetime.now(timezone.utc)-timedelta(hours=1)):continue
            cur.execute("""SELECT pa.line_user_id FROM parents pa JOIN parent_players pp ON pp.parent_id=pa.id
              JOIN players p ON p.id=pp.player_id
              WHERE pp.player_id=%s AND p.active=TRUE AND pa.deleted_at IS NULL
              AND NULLIF(BTRIM(pa.line_user_id),'') IS NOT NULL
              ORDER BY (pa.id IS NOT DISTINCT FROM %s) DESC,pa.is_primary DESC NULLS LAST,pa.id LIMIT 1""",
              (a["player_id"],a["signup_parent_id"]))
            recipient=cur.fetchone()
            status,error="no_recipient","未綁定可用 LINE 家長"
            if recipient:
                link=os.getenv("APP_BASE_URL","").strip().rstrip("/")
                msg=f"🙋 青山義工輪值提醒\n日期：{a['duty_date']}（{offset} 天後）\n組別：{a['group_name']}\n球員：{a['player_number']} {a['player_name']}\n請依輪值表出席；如需換班請事先協調。"
                if link:msg+="\n球隊 APP："+link
                try:
                    response=httpx.post("https://api.line.me/v2/bot/message/push",
                        headers={"Authorization":"Bearer "+token,"X-Line-Retry-Key":retry_key(aid,offset,day)},
                        json={"to":recipient["line_user_id"],"messages":[{"type":"text","text":msg}]},timeout=8)
                    ok=200<=response.status_code<300 or (response.status_code==409 and bool(response.headers.get("x-line-accepted-request-id")))
                    status,error=("sent","") if ok else ("failed",f"LINE HTTP {response.status_code}")
                except httpx.HTTPError: status,error="failed","LINE 連線失敗"
            cur.execute("""INSERT INTO volunteer_duty_reminders(assignment_id,days_before,status,error)
              VALUES(%s,%s,%s,%s) ON CONFLICT(assignment_id,days_before) DO UPDATE SET
              status=EXCLUDED.status,error=EXCLUDED.error,attempts=volunteer_duty_reminders.attempts+1,last_attempt=NOW()""",
              (aid,offset,status,error))
