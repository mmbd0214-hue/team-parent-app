/* Player-based duty roster, shares the existing authenticated api(). */
const dutyStatusText={scheduled:"已排定／待確認",completed:"已完成",absent:"缺席",cancelled:"已取消"};
const dutyGroupTeams={"少棒":["U10","U12"],"青少棒":["U13","U15"]};
let parentDutyData=null, parentDutyBusy=false, parentDutyLoad=0;
const parentDutyMonthStates=new Map();
let parentDutyRenderedKey=null;
function dutyDefaultOpenMonth(months,today){
  const current=today.slice(0,7);
  const keys=[...months].sort();
  return keys.includes(current)?current:keys.find(m=>m>current)||keys[keys.length-1];
}
function dutyYearDefault(){
  const parts=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Taipei",year:"numeric",month:"numeric",day:"numeric"}).formatToParts(new Date()).map(p=>[p.type,p.value]));
  return Number(parts.year)+(Number(parts.month)===12&&Number(parts.day)>=27?1:0);
}
function dutyPlayerLabel(p){return [p.number,p.name,p.team].filter(x=>x!==null&&x!==undefined&&x!=="").join(" ")}
function dutyPaused(p,date){return !!(p.pause_start&&p.pause_start<=date&&date<=p.pause_end)}
function dutyParentCell(s,d){
  if(!s)return '<td class="vd-roster-cell vd-no-slot"><span aria-label="未建立時段">—</span></td>';
  const players=d.players.filter(p=>dutyGroupTeams[s.group_name]?.includes(p.team)&&!dutyPaused(p,s.duty_date));
  const canSignup=!s.assignment_id&&!s.pending_legacy&&s.status==="open"&&s.duty_date>=d.today&&players.length>0;
  const sid=Number(s.id);
  let state="available",label="未安排",name="",actions="";
  if(s.status==="cancelled"){state="cancelled";label="停練／取消";}
  else if(s.pending_legacy){state="waiting";label="待核對";}
  else if(s.assignment_id){
    state=s.assignment_status==="completed"?"complete":s.assignment_status==="absent"?"absent":s.mine?"mine":"assigned";
    label=s.assignment_status==="completed"?"已完成":s.assignment_status==="absent"?"缺席":"已排定";
    name=`<strong class="vd-roster-name">${escapeHtml([s.player_number,s.player_name].filter(x=>x!==null&&x!==undefined&&x!=="").join(" "))}</strong><span class="vd-roster-team">${escapeHtml(s.player_team||"")}</span>`;
  }else if(s.status==="closed"||s.duty_date<d.today){state="closed";label="停止登記";}
  if(canSignup){
    label="可登記";
    actions=`<select aria-label="登記球員" id="dutyParentPlayer_${sid}" ${players.length===1?'hidden':''}>${players.map(p=>`<option value="${Number(p.id)}">${escapeHtml(dutyPlayerLabel(p))}</option>`).join("")}</select><button class="vd-roster-btn" type="button" data-vd-parent="signup" data-id="${sid}">登記</button>`;
  }else if(s.can_cancel){
    actions=`<button class="vd-roster-btn vd-roster-cancel" type="button" data-vd-parent="cancel" data-id="${sid}">取消登記</button>`;
  }else if(s.mine&&s.assignment_status==="scheduled"&&s.status!=="cancelled"){
    actions='<small class="vd-roster-note">換班請聯絡管理員</small>';
  }
  return `<td id="dutyParentSlot_${sid}" tabindex="-1" class="vd-roster-cell vd-cell-${state}${s.mine?' vd-cell-mine':''}">${name}<span class="vd-roster-badge vd-badge-${state}">${label}</span>${s.mine?'<span class="vd-my-marker">我的輪值</span>':''}${s.note?`<div class="vd-roster-note">${escapeHtml(s.note)}</div>`:""}${actions}</td>`;
}
function dutyNextSlots(d){
  const scheduled=d.slots.filter(s=>s.mine&&s.assignment_id&&s.assignment_status==="scheduled"&&s.status!=="cancelled"&&s.duty_date>=d.today)
    .sort((a,b)=>a.duty_date.localeCompare(b.duty_date)||a.group_name.localeCompare(b.group_name)||Number(a.id)-Number(b.id));
  // If siblings are scheduled on the same earliest date, show both.
  return scheduled.length?scheduled.filter(s=>s.duty_date===scheduled[0].duty_date):[];
}
function renderDutyNext(d){
  const area=$("dutyParentNext"),next=dutyNextSlots(d);
  if(!next.length){
    area.innerHTML=d.stats.length?'<div class="card vd-next-empty">此年度尚無即將到來的輪值</div>':"";
    return;
  }
  area.innerHTML=`<div class="card vd-next-card"><div class="vd-next-title">我的下一次輪值</div>${next.map(s=>{
    const weekday="日一二三四五六"[new Date(s.duty_date+"T00:00:00Z").getUTCDay()];
    const day=escapeHtml(s.duty_date.replace(/-/g,"/"));
    const label=escapeHtml(dutyPlayerLabel({number:s.player_number,name:s.player_name,team:s.player_team}));
    return `<button type="button" class="vd-next-link" data-duty-next="${Number(s.id)}"><span class="vd-next-info"><strong>${day}（${weekday}）｜${escapeHtml(s.group_name)}</strong><small>${label}${s.duty_date===d.today?" · 今天":""}</small></span><span class="vd-next-arrow" aria-hidden="true"></span></button>`;
  }).join("")}</div>`;
}
function jumpToDutySlot(id){
  const cell=$("dutyParentSlot_"+id);
  if(!cell)return;
  const month=cell.closest("details.vd-roster-month");
  if(month)month.open=true;
  cell.focus({preventScroll:true});
  cell.scrollIntoView({block:"center",behavior:"smooth"});
}
function renderDutyParent(d){
  $("dutyParentStats").innerHTML=d.stats.map(p=>`<div class="card vd-parent-stat"><strong>${escapeHtml(dutyPlayerLabel(p))}</strong><div class="vd-parent-counts"><span><b>${p.completed}</b>已完成</span><span><b>${p.scheduled}</b>已排定</span><span><b>${p.absent}</b>缺席</span></div>${p.pause_start?`<div class="vd-pause-notice">暫停輪值　${escapeHtml(p.pause_start)} ～ ${escapeHtml(p.pause_end)}</div>`:""}</div>`).join("")||'<div class="card">沒有已綁定的球員</div>';
  renderDutyNext(d);
  const months=new Map();
  for(const s of [...d.slots].sort((a,b)=>a.duty_date.localeCompare(b.duty_date))){
    const month=s.duty_date.slice(0,7);
    if(!months.has(month))months.set(month,new Map());
    const dates=months.get(month);
    if(!dates.has(s.duty_date))dates.set(s.duty_date,new Map());
    dates.get(s.duty_date).set(s.group_name,s);
  }
  const current=d.today.slice(0,7);
  const viewKey=$("dutyParentYear").value+"|"+current;
  const remembered=parentDutyMonthStates.get(viewKey);
  const defaultMonth=dutyDefaultOpenMonth(months.keys(),d.today);
  parentDutyRenderedKey=months.size?viewKey:null;
  $("dutyParentList").innerHTML=[...months].map(([month,dates])=>`<details class="card vd-roster-month" data-month="${escapeHtml(month)}"${(remembered?remembered.has(month):month===defaultMonth)?" open":""}><summary class="vd-month-summary"><span>${Number(month.slice(5))} 月輪值表</span>${month===current?'<span class="vd-month-current">本月</span>':""}<span class="vd-month-chevron" aria-hidden="true"></span></summary><table class="vd-roster-table"><colgroup><col class="vd-date-col"><col><col></colgroup><thead><tr><th scope="col">日期</th><th scope="col">少棒</th><th scope="col">青少棒</th></tr></thead><tbody>${[...dates].map(([day,groups])=>{
    const weekday="日一二三四五六"[new Date(day+"T00:00:00Z").getUTCDay()];
    return `<tr><th scope="row" class="vd-roster-date"><strong>${Number(day.slice(5,7))}/${Number(day.slice(8,10))}</strong><small>週${weekday}</small></th>${dutyParentCell(groups.get("少棒"),d)}${dutyParentCell(groups.get("青少棒"),d)}</tr>`;
  }).join("")}</tbody></table></details>`).join("")||'<div class="card muted">此年度尚無可查看的輪值時段</div>';
}
async function loadVolunteerDutyParent(){
  const seq=++parentDutyLoad, year=$("dutyParentYear").value;
  parentDutyData=null;
  $("dutyParentStats").textContent="";
  $("dutyParentNext").textContent="";
  const area=$("dutyParentList");
  if(parentDutyRenderedKey){
    parentDutyMonthStates.set(parentDutyRenderedKey,new Set([...area.querySelectorAll("details.vd-roster-month[open]")].map(el=>el.dataset.month)));
    parentDutyRenderedKey=null;
  }
  area.textContent="載入中…";
  try{
    const d=await api("/api/volunteer-duty?year="+encodeURIComponent(year));
    if(seq!==parentDutyLoad)return;
    parentDutyData=d;
    renderDutyParent(d);
  }catch(e){if(seq===parentDutyLoad)area.textContent=e.message;}
}
$("dutyParentYear").value=String(dutyYearDefault());
$("dutyParentYear").onchange=loadVolunteerDutyParent;
$("dutyParentRefresh").onclick=loadVolunteerDutyParent;
$("dutyParentNext").addEventListener("click",e=>{
  const button=e.target.closest("button[data-duty-next]");
  if(button)jumpToDutySlot(button.dataset.dutyNext);
});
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
