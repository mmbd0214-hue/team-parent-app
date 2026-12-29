"""No-network tests. Real PostgreSQL migration/integration requires a separate test database."""
import os
import unittest
from datetime import date,timedelta
from unittest.mock import patch
from fastapi import FastAPI,HTTPException
from fastapi.testclient import TestClient
import volunteer_duty as v

D=date(2027,1,2)
P=lambda id,team="U12",**kw:dict(id=id,name=f"P{id}",team=team,number=str(id),active=True,pause_start=None,pause_end=None,**kw)

class Fake:
    def __init__(self,operations):
        self.operations=list(operations);self.calls=[];self.result=None;self.rowcount=1
    def __enter__(self):return self
    def __exit__(self,*args):return False
    def cursor(self):return self
    def execute(self,sql,args=()):
        self.calls.append((sql,args))
        if not self.operations:raise AssertionError("unexpected query: "+sql)
        marker,result=self.operations.pop(0)
        assert marker in sql,(marker,sql)
        self.result=result
    def fetchone(self):return self.result
    def fetchall(self):return self.result

def admin(auth):
    if auth!="Bearer admin":raise HTTPException(403,"forbidden")
    return {"parent_id":None}

def parent(auth):
    if auth!="Bearer parent":raise HTTPException(401,"forbidden")
    return {"id":7}

def make_client(db):
    app=FastAPI()
    v.register_volunteer_duty(app,lambda:db,parent,admin)
    return TestClient(app)

def slot(**overrides):
    return {**dict(id=1,duty_date=D,group_name="少棒",status="open",version=2),**overrides}

def ready(*ops):
    return [("pg_advisory_xact_lock",None),("schema_migrations",{"?column?":1}),*ops]

class DutyTests(unittest.TestCase):
    def test_fairness_and_paused(self):
        p2=P(2);p2.update(pause_start=D,pause_end=D)
        players=[P(1),p2,P(3,"U15"),P(4),P(5)]
        s=slot()
        self.assertEqual(v.choose_player(players,{5},s,{1:2,4:1},{} )["id"],4)
        self.assertEqual(v.choose_player(players,{4,5},s,{1:2},{} )["id"],1)
        self.assertIsNone(v.choose_player(players,{1,4,5},s,{},{}))
    def test_stats_no_absence_completed(self):
        a=dict(player_id=1,player_name="P1",player_number="1",player_team="U12")
        result=v.aggregate_stats([P(1),P(2)],[{**a,"status":s} for s in ("scheduled","completed","absent","cancelled")])
        p=next(x for x in result if x["id"]==1)
        self.assertEqual((p["completed"],p["scheduled"],p["absent"]),(1,1,1))
    def test_auth_and_cron_secret(self):
        c=make_client(Fake([]))
        self.assertEqual(c.get("/api/admin/volunteer-duty?year=2027").status_code,403)
        self.assertEqual(c.post("/api/volunteer-duty/1/signup",json={"player_id":3,"version":1}).status_code,401)
        with patch.dict(os.environ,{"VOLUNTEER_CRON_SECRET":"x"*40}):
            self.assertEqual(c.post("/api/internal/volunteer-duty/reminders",headers={"Authorization":"Bearer wrong"}).status_code,404)
            with patch.object(v,"run_reminders") as run:
                self.assertEqual(c.post("/api/internal/volunteer-duty/reminders",headers={"Authorization":"Bearer "+"x"*40}).status_code,200)
                run.assert_called_once()
    def test_signup_link_and_version(self):
        db=Fake(ready(("FROM volunteer_duty_slots",slot(version=3))))
        c=make_client(db)
        r=c.post("/api/volunteer-duty/1/signup",headers={"Authorization":"Bearer parent"},json={"version":2,"player_id":4})
        self.assertEqual(r.status_code,409);self.assertFalse(db.operations)
        db=Fake(ready(("FROM volunteer_duty_slots",slot()),("FROM parent_players",None)))
        r=make_client(db).post("/api/volunteer-duty/1/signup",headers={"Authorization":"Bearer parent"},json={"version":2,"player_id":4})
        self.assertEqual(r.status_code,403);self.assertFalse(db.operations)
    def test_signup_success(self):
        db=Fake(ready(("FROM volunteer_duty_slots",slot()),("FROM parent_players",{"ok":1}),
            ("FROM volunteer_duty_assignments",None),("FROM players p",P(4)),
            ("FROM volunteer_duty_assignments",None),("INSERT INTO volunteer_duty_assignments",{"id":10}),
            ("UPDATE volunteer_duty_slots",None),("INSERT INTO audit_logs",None)))
        with patch.object(v,"today",return_value=D-timedelta(days=1)):
            r=make_client(db).post("/api/volunteer-duty/1/signup",headers={"Authorization":"Bearer parent"},json={"version":2,"player_id":4})
        self.assertEqual(r.status_code,200,r.text);self.assertFalse(db.operations)
    def test_attendance_future_and_record(self):
        for day,code in [(D-timedelta(days=1),422),(D,200)]:
            ops=ready(("FROM volunteer_duty_slots",slot()),("FROM volunteer_duty_assignments",{"id":10,"status":"scheduled"}))
            if code==200:ops += [("UPDATE volunteer_duty_assignments",None),("UPDATE volunteer_duty_slots",None),("INSERT INTO audit_logs",None)]
            db=Fake(ops)
            with patch.object(v,"today",return_value=day):
                r=make_client(db).put("/api/admin/volunteer-duty/1/attendance",headers={"Authorization":"Bearer admin"},json={"version":2,"status":"absent"})
            self.assertEqual(r.status_code,code,r.text);self.assertFalse(db.operations)
    def test_january_import_preserves_cancelled_and_pending(self):
        db=Fake(ready(*[("INSERT INTO volunteer_duty_slots",None)]*10,("INSERT INTO audit_logs",None)))
        r=make_client(db).post("/api/admin/volunteer-duty/import-january-2027",headers={"Authorization":"Bearer admin"})
        self.assertEqual(r.status_code,200,r.text)
        entries=[(sql,args) for sql,args in db.calls if "INSERT INTO volunteer_duty_slots" in sql]
        self.assertEqual(len(entries),10)
        self.assertTrue(all("ON CONFLICT(duty_date,group_name) DO NOTHING" in sql for sql,args in entries))
        self.assertIn((date(2027,1,16),"青少棒","cancelled","U15期末考前一週停練",""),[a for _,a in entries])
        self.assertIn((date(2027,1,1),"青少棒","closed","","展翔爸"),[a for _,a in entries])
        self.assertIn((date(2027,1,30),"少棒","open","",""),[a for _,a in entries])
    def test_cancel_reason_required(self):
        for reason in ("", "   "):
            db=Fake([])
            r=make_client(db).put("/api/admin/volunteer-duty/1/state",headers={"Authorization":"Bearer admin"},json={"version":2,"status":"cancelled","reason":reason})
            self.assertEqual(r.status_code,422)
            self.assertFalse(db.calls)
    def test_cancel_reason_saved_with_assignment_cancel_and_audit(self):
        db=Fake(ready(("FROM volunteer_duty_slots",slot(note="原備註")),("FROM volunteer_duty_assignments",{"id":10,"status":"scheduled"}),
            ("UPDATE volunteer_duty_assignments",None),("UPDATE volunteer_duty_slots",None),("INSERT INTO audit_logs",None)))
        r=make_client(db).put("/api/admin/volunteer-duty/1/state",headers={"Authorization":"Bearer admin"},json={"version":2,"status":"cancelled","reason":"  下雨  "})
        self.assertEqual(r.status_code,200,r.text);self.assertFalse(db.operations)
        write=next((sql,args) for sql,args in db.calls if "UPDATE volunteer_duty_slots" in sql)
        self.assertEqual(write[1],("cancelled","下雨",1))
        self.assertNotIn("note=",write[0])
        self.assertIn("下雨",db.calls[-1][1][-1])
    def test_cancel_reason_edit_and_reopen(self):
        for status,reason in [("cancelled","場地維護"),("open","")]:
            db=Fake(ready(("FROM volunteer_duty_slots",slot(status="cancelled",cancel_reason="下雨")),("FROM volunteer_duty_assignments",None),
                ("UPDATE volunteer_duty_slots",None),("INSERT INTO audit_logs",None)))
            with patch.object(v,"today",return_value=D-timedelta(days=1)):
                r=make_client(db).put("/api/admin/volunteer-duty/1/state",headers={"Authorization":"Bearer admin"},json={"version":2,"status":status,"reason":reason})
            self.assertEqual(r.status_code,200,r.text);self.assertFalse(db.operations)
            self.assertEqual(db.calls[-2][1],(status,reason,1))
            self.assertIn("下雨",db.calls[-1][1][-1])
    def test_cancel_reason_preserves_completed_guard(self):
        db=Fake(ready(("FROM volunteer_duty_slots",slot()),("FROM volunteer_duty_assignments",{"id":10,"status":"completed"})))
        r=make_client(db).put("/api/admin/volunteer-duty/1/state",headers={"Authorization":"Bearer admin"},json={"version":2,"status":"cancelled","reason":"下雨"})
        self.assertEqual(r.status_code,409);self.assertFalse(db.operations)
    def test_parent_receives_cancel_reason(self):
        s=slot(status="cancelled",note="原備註",cancel_reason="下雨",player_id=None,assignment_id=None,source=None,assignment_status=None)
        db=Fake([("schema_migrations",{"ok":1}),("FROM players p",[]),("FROM volunteer_duty_assignments",[]),("FROM volunteer_duty_slots",[s])])
        with patch.object(v,"today",return_value=D-timedelta(days=1)):
            r=make_client(db).get("/api/volunteer-duty?year=2027",headers={"Authorization":"Bearer parent"})
        self.assertEqual(r.status_code,200,r.text)
        self.assertEqual(r.json()["slots"][0]["note"],"停練原因：下雨\n備註：原備註")
        self.assertFalse(db.operations)
    def test_retry_key_stable_and_distinct(self):
        self.assertEqual(v.retry_key(1,3,D),v.retry_key(1,3,D))
        self.assertNotEqual(v.retry_key(1,3,D),v.retry_key(1,1,D))
    def test_parent_cancel_admin_assignment(self):
        db=Fake(ready(("FROM volunteer_duty_slots",slot()),("FROM volunteer_duty_assignments",{"id":10,"status":"scheduled","player_id":4,"source":"auto"}),("FROM parent_players",{"ok":1})))
        with patch.object(v,"today",return_value=D-timedelta(days=1)):
            r=make_client(db).post("/api/volunteer-duty/1/cancel",headers={"Authorization":"Bearer parent"},json={"version":2})
        self.assertEqual(r.status_code,409);self.assertFalse(db.operations)

if __name__=="__main__":unittest.main()
