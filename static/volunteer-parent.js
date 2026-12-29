/* Player-based duty roster, shares the existing authenticated api(). */
const dutyStatusText={scheduled:"已排定／待確認",completed:"已完成",absent:"缺席",cancelled:"已取消"};
const dutyGroupTeams={"少棒":["U10","U12"],"青少棒":["U13","U15"]};
let parentDutyData=null, parentDutyBusy=false, parentDutyLoad=0;
function dutyYearDefault(){
  const parts=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Taipei",year:"numeric",month:"numeric",day:"numeric"}).formatToParts(new Date()).map(p=>[p.type,p.value]));
  return Number(parts.year)+(Number(parts.month)===12&&Number(parts.day)>=27?1:0);
}
function dutyPlayerLabel(p){return [p.number,p.name,p.team].filter(x=>x!==null&&x!==undefined&&x!=="").join(" ")}
function dutyPaused(p,date){return !!(p.pause_start&&p.pause_start<=date&&date<=p.pause_end)}
async function loadVolunteerDutyParent(){
  const seq=++parentDutyLoad, year=$("dutyParentYear").value;
  parentDutyData=null;
  $("dutyParentStats").textContent="";
  const area=$("dutyParentList");
  area.textContent="載入中…";
  try{
    const d=await api("/api/volunteer-duty?year="+encodeURIComponent(year));
    if(seq!==parentDutyLoad)return;
    parentDutyData=d;
    $("dutyParentStats").innerHTML=d.stats.map(p=>`<div class="card vd-stat"><strong>${escapeHtml(dutyPlayerLabel(p))}</strong><div class="vd-counts"><span>已完成 <b>${p.completed}</b></span><span>已排定 <b>${p.scheduled}</b></span><span>缺席 <b>${p.absent}</b></span></div>${p.pause_start?`<div class="meta">暫停輪值：${escapeHtml(p.pause_start)} ～ ${escapeHtml(p.pause_end)}</div>`:""}</div>`).join("")||'<div class="card">沒有已綁定的球員</div>';
    area.innerHTML=d.slots.map(s=>{
      const players=d.players.filter(p=>dutyGroupTeams[s.group_name]?.includes(p.team)&&!dutyPaused(p,s.duty_date));
      const canSignup=!s.assignment_id&&!s.pending_legacy&&s.status==="open"&&s.duty_date>=d.today&&players.length;
      const name=s.assignment_id?escapeHtml(dutyPlayerLabel({number:s.player_number,name:s.player_name,team:s.player_team})):s.pending_legacy?"待管理員核對舊排班":"尚未安排";
      const sid=Number(s.id);
      return `<div class="card vd-slot"><div class="top"><strong>${escapeHtml(s.duty_date)}｜${escapeHtml(s.group_name)}</strong><span class="vd-state">${s.status==="cancelled"?"已取消":s.mine?"我的輪值":s.assignment_id?"已安排":s.status==="closed"?"停止登記":"可登記"}</span></div><div>${name}</div>${s.assignment_id?`<div class="meta">${dutyStatusText[s.assignment_status]||""}</div>`:""}${s.note?`<div class="meta">${escapeHtml(s.note)}</div>`:""}${canSignup?`<label>選擇球員<select id="dutyParentPlayer_${sid}">${players.map(p=>`<option value="${Number(p.id)}">${escapeHtml(dutyPlayerLabel(p))}</option>`).join("")}</select></label><button type="button" data-vd-parent="signup" data-id="${sid}">登記義工</button>`:s.can_cancel?`<button type="button" class="secondary" data-vd-parent="cancel" data-id="${sid}">取消自行登記</button>`:s.mine&&s.assignment_status==="scheduled"?'<div class="meta">如需換班，請事先協調並聯絡管理員。</div>':""}</div>`;
    }).join("")||'<div class="card muted">此年度尚無可查看的輪值時段</div>';
  }catch(e){if(seq===parentDutyLoad)area.textContent=e.message;}
}
$("dutyParentYear").value=String(dutyYearDefault());
$("dutyParentYear").onchange=loadVolunteerDutyParent;
$("dutyParentRefresh").onclick=loadVolunteerDutyParent;
$("dutyParentList").addEventListener("click",async e=>{
  const btn=e.target.closest("button[data-vd-parent]");
  if(!btn||parentDutyBusy||!parentDutyData)return;
  const s=parentDutyData.slots.find(x=>String(x.id)===btn.dataset.id);
  if(!s)return;
  const action=btn.dataset.vdParent;
  const body={version:s.version};
  if(action==="signup"){
    body.player_id=Number($("dutyParentPlayer_"+s.id)?.value);
    if(!body.player_id)return;
    if(!confirm(`確定登記 ${s.duty_date} ${s.group_name} 義工？`))return;
  }else if(!confirm("確定取消自行登記？若已正式排班請聯絡管理員。"))return;
  parentDutyBusy=true;btn.disabled=true;
  try{await api(`/api/volunteer-duty/${s.id}/${action}`,{method:"POST",body:JSON.stringify(body)});toast("輪值已更新");}
  catch(e){toast(e.message);}
  finally{parentDutyBusy=false;await loadVolunteerDutyParent();}
});
