/* Integrated admin roster; shares existing cookie/CSRF and api(). */
let adminDutyData=null, adminDutyBusy=false, adminDutyLoad=0;
const adminDutyMonthStates=new Map();
let adminDutyRenderedKey=null;
function adminDutyCaptureMonths(){
  if(!adminDutyRenderedKey)return;
  const area=$("dutyAdminSlots");
  adminDutyMonthStates.set(adminDutyRenderedKey,new Set([...area.querySelectorAll("details.vda-month[open]")].map(el=>el.dataset.month)));
  adminDutyRenderedKey=null;
}
function adminDutyDefaultMonth(months,today){
  const current=today.slice(0,7),keys=[...months].sort();
  return keys.includes(current)?current:keys.find(m=>m>current)||keys[keys.length-1];
}
const adminDutyStatus={scheduled:"待確認",completed:"已完成",absent:"缺席",cancelled:"取消"};
const adminDutyGroups={"少棒":["U10","U12"],"青少棒":["U13","U15"]};
function adminDutyDefaultYear(){
  const p=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Taipei",year:"numeric",month:"numeric",day:"numeric"}).formatToParts(new Date()).map(p=>[p.type,p.value]));
  return Number(p.year)+(Number(p.month)===12&&Number(p.day)>=27?1:0);
}
function adminDutyLabel(p){return [p.number,p.name,p.team].filter(x=>x!==null&&x!==undefined&&x!=="").join(" ")}
function adminDutyPaused(p,day){return !!(p.pause_start&&p.pause_start<=day&&day<=p.pause_end)}
function adminDutyNextSaturday(){
  const parts=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(p=>[p.type,p.value]));
  const now=new Date(Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day)));
  now.setUTCDate(now.getUTCDate()+((6-now.getUTCDay()+7)%7));
  return now.toISOString().slice(0,10);
}
function adminDutyRenderSlot(s,d,group){
  if(!s)return `<div class="vda-group vda-group-empty"><div class="vda-group-head"><strong>${escapeHtml(group)}</strong></div><div class="muted">未建立輪值時段</div></div>`;
    const id=Number(s.id);
    const options=d.players.filter(p=>p.active&&adminDutyGroups[s.group_name]?.includes(p.team)&&!adminDutyPaused(p,s.duty_date));
    const current=s.assignment_id?escapeHtml(adminDutyLabel({number:s.player_number,name:s.player_name,team:s.player_team})):"未安排";
    const warn=s.assignment_id&&(!s.player_active||(s.pause_start&&s.pause_start<=s.duty_date&&s.duty_date<=s.pause_end));
    const editable=s.status!=="cancelled"&&(!s.assignment_id||s.assignment_status==="scheduled");
    if(s.status==="cancelled")return `<div class="panel vd-slot vda-group vda-group-cancelled"><div class="vda-group-head"><strong>${escapeHtml(s.group_name)}</strong><span class="tag red">停練／取消</span></div><div class="muted">${escapeHtml(s.note||"")}</div>${s.cancel_reason?`<div>停練原因：${escapeHtml(s.cancel_reason)}</div>`:""}<div class="vd-actions"><button class="ghost" type="button" data-vd="state" data-value="cancelled" data-id="${id}">修改取消原因</button>${s.duty_date>=d.today?`<button class="ghost" type="button" data-vd="state" data-value="open" data-id="${id}">重新開放</button>`:""}</div></div>`;
    return `<div class="panel vd-slot vda-group"><div class="vda-group-head"><strong>${escapeHtml(s.group_name)}</strong><span class="tag ${s.status==="open"?"green":"amber"}">${s.status==="open"?"開放登記":"停止登記"}</span></div><div class="vda-assignee"><strong>${current}</strong> ${s.assignment_id?`<span class="tag ${s.assignment_status==="completed"?"green":s.assignment_status==="absent"?"red":"amber"}">${adminDutyStatus[s.assignment_status]||""}</span>`:""}${warn?'<span class="tag red">球員已停用或暫停，請調整</span>':""}</div>${s.note?`<div class="muted">${escapeHtml(s.note)}</div>`:""}${s.legacy_label?`<div class="tag amber">舊表待核對：${escapeHtml(s.legacy_label)}</div>`:""}${editable?`<div class="vd-actions"><select id="dutyAssign_${id}" aria-label="輪值球員"><option value="">未安排</option>${options.map(p=>`<option value="${Number(p.id)}" ${p.id===s.player_id?"selected":""}>${escapeHtml(adminDutyLabel(p))}</option>`).join("")}</select><button type="button" data-vd="assign" data-id="${id}">儲存安排</button></div>`:""}<div class="vd-actions">${s.assignment_id&&s.duty_date<=d.today?`<button type="button" data-vd="attendance" data-value="completed" data-id="${id}">確認完成</button><button type="button" class="ghost" data-vd="attendance" data-value="absent" data-id="${id}">缺席</button><button type="button" class="ghost" data-vd="attendance" data-value="scheduled" data-id="${id}">重設待確認</button>`:""}${s.status==="open"||s.duty_date>=d.today?`<button type="button" class="ghost" data-vd="state" data-value="${s.status==="open"?"closed":"open"}" data-id="${id}">${s.status==="open"?"停止登記":"開放登記"}</button>`:""}${editable?`<button type="button" class="ghost vd-danger" data-vd="state" data-value="cancelled" data-id="${id}">取消時段</button>`:""}</div></div>`;
}
function adminDutyRenderRoster(d,group){
  adminDutyCaptureMonths();
  const months=new Map();
  const visible=d.slots.filter(s=>!group||s.group_name===group).sort((a,b)=>a.duty_date.localeCompare(b.duty_date));
  for(const s of visible){
    const month=s.duty_date.slice(0,7);
    if(!months.has(month))months.set(month,new Map());
    const days=months.get(month);
    if(!days.has(s.duty_date))days.set(s.duty_date,new Map());
    days.get(s.duty_date).set(s.group_name,s);
  }
  const current=d.today.slice(0,7);
  const key=$("dutyAdminYear").value+"|"+current+"|"+group;
  const remembered=adminDutyMonthStates.get(key),defaultMonth=adminDutyDefaultMonth(months.keys(),d.today);
  const groups=group?[group]:["少棒","青少棒"];
  adminDutyRenderedKey=months.size?key:null;
  $("dutyAdminSlots").innerHTML=[...months].map(([month,days])=>`<details class="vda-month" data-month="${escapeHtml(month)}"${(remembered?remembered.has(month):month===defaultMonth)?" open":""}><summary class="vda-month-summary"><strong>${Number(month.slice(5))} 月輪值安排</strong>${month===current?'<span class="vda-current">本月</span>':""}<span class="vda-date-count">${days.size} 個日期</span><span class="vda-chevron" aria-hidden="true"></span></summary><div class="vda-month-days">${[...days].map(([day,slots])=>{
    const weekday="日一二三四五六"[new Date(day+"T00:00:00Z").getUTCDay()];
    return `<section class="vda-day"><h4 class="vda-day-title">${escapeHtml(day.replace(/-/g,"/"))}（${weekday}）</h4><div class="vda-day-groups">${groups.map(g=>adminDutyRenderSlot(slots.get(g),d,g)).join("")}</div></section>`;
  }).join("")}</div></details>`).join("")||'<div class="panel muted">尚無輪值日期</div>';
}
function adminDutyRender(){
  const d=adminDutyData;if(!d)return;
  const group=$("dutyAdminGroup").value;
  const live=d.slots.filter(s=>s.status!=="cancelled");
  $("dutyAdminSummary").innerHTML=`<div class="vd-counts"><span>輪值時段 <b>${live.length}</b></span><span>未安排 <b>${live.filter(s=>!s.assignment_id&&!s.legacy_label).length}</b></span><span>已完成 <b>${live.filter(s=>s.assignment_status==="completed").length}</b></span><span>缺席 <b>${live.filter(s=>s.assignment_status==="absent").length}</b></span></div>`;
  adminDutyRenderRoster(d,group);
  $("dutyAdminStats").innerHTML=`<div class="tableWrap"><table><thead><tr><th>背號</th><th>球員</th><th>組別</th><th>完成</th><th>已排定</th><th>缺席</th><th>暫停輪值</th><th>操作</th></tr></thead><tbody>${d.stats.filter(p=>!group||adminDutyGroups[group]?.includes(p.team)).map(p=>`<tr><td>${escapeHtml(String(p.number||""))}</td><td>${escapeHtml(p.name)}${p.active?"":'（非現役）'}</td><td>${escapeHtml(p.team)}</td><td>${p.completed}</td><td>${p.scheduled}</td><td>${p.absent}</td><td>${p.pause_start?escapeHtml(p.pause_start+" ～ "+p.pause_end)+(p.pause_reason?`<div class="muted">${escapeHtml(p.pause_reason)}</div>`:""):"—"}</td><td>${p.active?`<button type="button" class="ghost" data-vd="pause" data-id="${Number(p.id)}">設定暫停</button>${p.pause_start?`<button type="button" class="ghost" data-vd="unpause" data-id="${Number(p.id)}">解除</button>`:""}`:""}</td></tr>`).join("")}</tbody></table></div>`;
  $("dutyAdminCancelled").textContent=d.slots.filter(s=>s.status==="cancelled").length+" 個已取消時段（Excel 保留明細）";
  $("dutyReminderState").textContent=d.reminders_enabled?(d.line_configured?"LINE 自動提醒已設定啟用（每日台灣時間 09:00 起，服務須持續運作）。":"自動提醒啟用，但未設定 LINE token。"):d.cron_configured?"已設定外部排程金鑰，請確認 GitHub 排程已啟用。":"LINE 自動提醒尚未啟用（請設定 Render 環境變數）。";
  $("dutyReminderLogs").innerHTML=d.reminders.length?`<div class="tableWrap"><table><thead><tr><th>輪值日</th><th>球員</th><th>提前</th><th>結果</th><th>嘗試</th></tr></thead><tbody>${d.reminders.map(r=>`<tr><td>${escapeHtml(r.duty_date)}</td><td>${escapeHtml(r.player_name)}</td><td>${r.days_before} 天</td><td>${r.status==="sent"?"LINE 已接受":r.status==="no_recipient"?"無可用家長":escapeHtml(r.error||"失敗")}</td><td>${r.attempts}</td></tr>`).join("")}</tbody></table></div>`:'<div class="muted">尚無提醒紀錄</div>';
}
async function loadVolunteerDutyAdmin(){
  const seq=++adminDutyLoad;
  adminDutyData=null;
  adminDutyCaptureMonths();
  ["dutyAdminSlots","dutyAdminStats","dutyAdminSummary","dutyReminderLogs","dutyAdminCancelled"].forEach(id=>$(id).textContent="");
  $("dutyAdminError").textContent="載入中…";
  try{
    const data=await api("/api/admin/volunteer-duty?year="+encodeURIComponent($("dutyAdminYear").value));
    if(seq!==adminDutyLoad)return;
    adminDutyData=data;adminDutyRender();$("dutyAdminError").textContent="";
  }catch(e){if(seq===adminDutyLoad)$("dutyAdminError").textContent=e.message;}
}
async function dutyAdminMutate(path,method,body){
  if(adminDutyBusy)return;
  adminDutyBusy=true;
  try{
    const res=await api("/api/admin/volunteer-duty"+path,{method,body:body===undefined?undefined:JSON.stringify(body)});
    toast(res.filled!==undefined?`已排班 ${res.filled} 筆，尚有 ${res.unfilled.length} 個空缺`:res.created_count!==undefined?`已新增 ${res.created_count} 個時段`:"義工資料已更新");
    if(res.unfilled?.length)alert("尚無可排球員：\n"+res.unfilled.join("\n"));
  }catch(e){toast(e.message);}
  finally{adminDutyBusy=false;await loadVolunteerDutyAdmin();}
}
$("dutyAdminYear").value=String(adminDutyDefaultYear());
$("dutyAdminYear").onchange=loadVolunteerDutyAdmin;
$("dutyAdminGroup").onchange=adminDutyRender;
$("dutyAdminRefresh").onclick=loadVolunteerDutyAdmin;
$("dutyAdminStart").value=adminDutyNextSaturday();
$("dutyAdminEnd").value=$("dutyAdminStart").value;
$("dutyAdminStart").onchange=()=>{$("dutyAdminEnd").value=$("dutyAdminStart").value;};
$("dutyAdminCreate").onsubmit=e=>{
  e.preventDefault();
  const groups=[...document.querySelectorAll('input[name="dutyGroups"]:checked')].map(x=>x.value);
  if(!groups.length)return toast("至少選擇一個組別");
  const start=$("dutyAdminStart").value,end=$("dutyAdminEnd").value;
  if(!confirm(`從 ${start} 至 ${end} 每隔七天新增輪值（已有日期不覆蓋）？`))return;
  $("dutyAdminYear").value=start.slice(0,4);
  dutyAdminMutate("/dates","POST",{start_date:start,end_date:end,groups,note:$("dutyAdminNote").value});
};
$("dutyAdminImportJanuary").onclick=()=>{
  if(!confirm("匯入 2027 年 1 月舊輪值表？已有輪值時段不會覆蓋；舊家長稱呼需手動核對球員，青少棒 1/16 標記取消。"))return;
  $("dutyAdminYear").value="2027";
  dutyAdminMutate("/import-january-2027","POST");
};
$("dutyAdminAuto").onclick=()=>{
  if(!$("dutyAdminYear").checkValidity())return toast("請輸入有效年度");
  if(!confirm(`確定為 ${$("dutyAdminYear").value} 年從今天起的全部空缺時段自動排班？已安排的人員不變更。`))return;
  dutyAdminMutate("/auto","POST",{year:Number($("dutyAdminYear").value)});
};
$("dutyAdminExport").onclick=async()=>{
  try{await downloadAdminFile("/api/admin/volunteer-duty/export.xlsx?year="+encodeURIComponent($("dutyAdminYear").value),`義工輪值_${$("dutyAdminYear").value}.xlsx`);}catch(e){toast(e.message);}
};
$("volunteers").addEventListener("click",e=>{
  const btn=e.target.closest("button[data-vd]");
  if(!btn||adminDutyBusy||!adminDutyData)return;
  const action=btn.dataset.vd,id=Number(btn.dataset.id);
  if(action==="pause"){
    const p=adminDutyData.players.find(x=>x.id===id);if(!p)return;
    $("dutyPauseId").value=String(id);$("dutyPauseName").textContent=adminDutyLabel(p);
    $("dutyPauseStart").value=p.pause_start||adminDutyData.today;$("dutyPauseEnd").value=p.pause_end||adminDutyData.today;
    $("dutyPauseReason").value=p.pause_reason||"";$("dutyPauseDialog").showModal();return;
  }
  if(action==="unpause"){
    if(confirm("確定解除暫停輪值？"))dutyAdminMutate("/players/"+id+"/pause","DELETE");
    return;
  }
  const s=adminDutyData.slots.find(x=>x.id===id);if(!s)return;
  const body={version:s.version};
  if(action==="assign"){
    body.player_id=Number($("dutyAssign_"+id).value)||null;
    if(!confirm("確定修改輪值人員？原安排會保留取消紀錄。"))return;
    dutyAdminMutate("/"+id+"/assignment","PUT",body);
  }else if(action==="state"||action==="attendance"){
    body.status=btn.dataset.value;
    if(action==="state"&&body.status==="cancelled"){
      const value=prompt(`${s.duty_date} ${s.group_name}\n請輸入停練／取消原因（家長端可見）：`,s.cancel_reason||"");
      if(value===null)return;
      body.reason=value.trim();
      if(!body.reason)return toast("請填寫停練／取消原因");
      if(body.reason.length>300)return toast("原因不可超過 300 字");
      if(s.status!=="cancelled"&&!confirm("確定取消此時段？已安排的義工也會取消。"))return;
    }else if(!confirm(`確定更新 ${s.duty_date} ${s.group_name} 的${action==="state"?"時段":"出席"}狀態？`))return;
    dutyAdminMutate("/"+id+"/"+action,"PUT",body);
  }
});
$("dutyPauseForm").onsubmit=e=>{
  e.preventDefault();if(adminDutyBusy)return;
  const id=Number($("dutyPauseId").value);
  const body={start_date:$("dutyPauseStart").value,end_date:$("dutyPauseEnd").value,reason:$("dutyPauseReason").value};
  if(!confirm("設定暫停不會自動取消已排好的時段，請另外確認是否需要更換。是否繼續？"))return;
  $("dutyPauseDialog").close();dutyAdminMutate("/players/"+id+"/pause","PUT",body);
};
$("dutyPauseClose").onclick=()=>$("dutyPauseDialog").close();
