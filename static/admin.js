
let adminToken="",csrfToken="",cache={players:[],parents:[],events:[],payments:[]},currentEventId=null;
const $=id=>document.getElementById(id),fmtMoney=n=>new Intl.NumberFormat("zh-TW",{style:"currency",currency:"TWD",maximumFractionDigits:0}).format(Number(n||0));
async function api(path,options={}){
  options.headers={...(options.headers||{}),"Content-Type":"application/json"};
  if(csrfToken)options.headers["X-CSRF-Token"]=csrfToken;
  options.credentials="same-origin";options.cache="no-store";
  const r=await fetch(path,options),data=await r.json();
  if(!r.ok){if(r.status===401){csrfToken="";showLogin()}
    throw new Error(typeof data.detail==="string"?data.detail:"操作失敗，請重新整理後重試")}
  return data;
}
function toast(m){$("toast").textContent=m;$("toast").classList.add("show");setTimeout(()=>$("toast").classList.remove("show"),2200)}
function showLogin(){$("loginBox").classList.remove("hidden");$("adminApp").classList.add("hidden")}function showAdmin(){$("loginBox").classList.add("hidden");$("adminApp").classList.remove("hidden")}
$("loginBtn").onclick=async()=>{try{const r=await api("/api/admin/login",{method:"POST",body:JSON.stringify({password:$("adminPassword").value})});csrfToken=r.csrf_token;showAdmin();await loadAll()}catch(e){$("loginError").textContent=e.message}};
$("adminPassword").addEventListener("keydown",e=>{if(e.key==="Enter")$("loginBtn").click()});$("logoutBtn").onclick=async()=>{try{await api("/api/auth/logout",{method:"POST"})}finally{csrfToken="";sessionStorage.removeItem("adminToken");showLogin()}};
const titles={dashboard:"總覽",players:"球員管理",parents:"家長管理",events:"活動 / 比賽",payments:"繳費管理",messages:"LINE 訊息中心",announcements:"公告管理",volunteers:"義工排班"};

async function loadLineQuota(){
  const loading=$("lineQuotaLoading");
  const content=$("lineQuotaContent");
  const error=$("lineQuotaError");

  if(!loading || !content || !error)return;

  loading.classList.remove("hidden");
  content.classList.add("hidden");
  error.classList.add("hidden");

  try{
    const q=await api("/api/admin/line/quota");

    $("lineQuotaUsage").textContent=Number(q.usage||0).toLocaleString("zh-TW");

    if(q.type==="limited" && q.limit!==null){
      $("lineQuotaLimit").textContent=Number(q.limit).toLocaleString("zh-TW");
      $("lineQuotaRemaining").textContent=Number(q.remaining||0).toLocaleString("zh-TW");

      const pct=Math.max(0,Math.min(100,Number(q.percent||0)));
      $("lineQuotaBarFill").style.width=`${pct}%`;
      $("lineQuotaMeta").textContent=`已使用 ${pct}% ・ LINE 回傳的本月用量為概算值`;

      if(Number(q.remaining)===0){
        $("lineQuotaMeta").textContent=`⚠️ 本月可發送額度已用完 ・ LINE 回傳的本月用量為概算值`;
      }
    }else{
      $("lineQuotaLimit").textContent="未設定";
      $("lineQuotaRemaining").textContent="—";
      $("lineQuotaBarFill").style.width="0%";
      $("lineQuotaMeta").textContent="LINE 回傳 type=none，目前沒有設定目標上限。";
    }

    loading.classList.add("hidden");
    content.classList.remove("hidden");
  }catch(e){
    loading.classList.add("hidden");
    error.textContent=`額度查詢失敗：${e.message}`;
    error.classList.remove("hidden");
  }
}

$("refreshLineQuotaBtn")?.addEventListener("click",loadLineQuota);

$("downloadBackupBtn")?.addEventListener("click",async()=>{
  const btn=$("downloadBackupBtn");
  const oldText=btn.textContent;
  try{
    btn.disabled=true;
    btn.textContent="備份產生中...";
    const r=await fetch("/api/admin/backup",{credentials:"same-origin"});
    if(!r.ok){
      let msg="備份失敗";
      try{msg=(await r.json()).detail||msg}catch{}
      throw new Error(msg);
    }
    const blob=await r.blob();
    const cd=r.headers.get("Content-Disposition")||"";
    const match=cd.match(/filename="?([^";]+)"?/i);
    const filename=match?.[1]||`team_backup_${new Date().toISOString().slice(0,10)}.zip`;
    const url=URL.createObjectURL(blob);
    const a=document.createElement("a");
    a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();
    URL.revokeObjectURL(url);
    toast("完整備份已下載");
  }catch(e){toast(e.message)}
  finally{btn.disabled=false;btn.textContent=oldText}
});

window.showPage=async p=>{document.querySelectorAll(".page").forEach(x=>x.classList.add("hidden"));$(p).classList.remove("hidden");document.querySelectorAll("nav button").forEach(b=>b.classList.toggle("active",b.dataset.page===p));$("pageTitle").textContent=titles[p];if(p==="dashboard")await loadDashboard();if(p==="players")await loadPlayers();if(p==="parents")await loadParents();if(p==="events")await loadEvents();if(p==="payments")await loadPayments();if(p==="messages")await loadLineQuota();if(p==="messages")await loadMessages();if(p==="announcements")await loadAdminAnnouncements();if(p==="volunteers")await loadVolunteerDutyAdmin();};
document.querySelectorAll("nav button").forEach(b=>b.onclick=()=>showPage(b.dataset.page));
async function loadAll(){await Promise.all([loadPlayers(),loadParents(),loadEvents(),loadPayments(),loadDashboard()])}
async function loadDashboard(){const d=await api("/api/admin/dashboard");$("stats").innerHTML=[["球員",d.players],["家長",d.parents],["未綁定家長",d.unbound_parents],["近期活動",d.events],["未回覆",d.pending_replies],["未收款",fmtMoney(d.unpaid)]].map(x=>`<div class="stat"><div class="l">${x[0]}</div><div class="k">${x[1]}</div></div>`).join("")}

async function loadPlayers(){cache.players=await api("/api/admin/players");$("playerTable").innerHTML=`<div class="tableWrap"><table><thead><tr><th>背號</th><th>姓名</th><th>組別</th><th>綁定碼</th><th>家長</th><th>狀態</th><th>操作</th></tr></thead><tbody>${cache.players.map(p=>`<tr><td>${p.number||"-"}</td><td><strong>${p.name}</strong></td><td>${p.team}</td><td><code class="bindCode">${p.bind_code||"-"}</code><div class="muted">${p.linked_parent_count}/${p.max_parents} 位家長</div></td><td>${(p.parents||[]).map(x=>`<span class="tag">${x.display_name}</span>`).join("")||"-"}</td><td><span class="tag ${p.active?"green":"red"}">${p.active?"啟用":"停用"}</span></td><td><div class="rowActions"><button onclick="copyCode('${p.bind_code}')">複製碼</button><button onclick="resetCode(${p.id})">重設碼</button><button onclick="openPlayer(${p.id})">編輯</button><button onclick="openBind(null,${p.id})">綁家長</button><button onclick="deletePlayer(${p.id}, '${p.name.replace(/'/g, "\\'")}')">刪除</button></div></td></tr>`).join("")}</tbody></table></div>`}
window.copyCode=async c=>{try{await navigator.clipboard.writeText(c);toast("綁定碼已複製")}catch{toast(`綁定碼：${c}`)}};
window.resetCode=async id=>{if(!confirm("重設後舊綁定碼會立即失效，確定嗎？"))return;const r=await api(`/api/admin/players/${id}/reset-bind-code`,{method:"POST"});toast(`新綁定碼：${r.bind_code}`);await loadPlayers()};
window.openPlayer=id=>{const p=id?cache.players.find(x=>x.id===id):null;$("playerDialogTitle").textContent=p?"編輯球員":"新增球員";$("playerId").value=p?.id||"";$("playerNameInput").value=p?.name||"";$("playerTeamInput").value=p?.team||"";$("playerNumberInput").value=p?.number||"";$("playerMaxParentsInput").value=p?.max_parents||2;$("playerActiveInput").checked=p?.active??true;playerDialog.showModal()};
$("playerForm").onsubmit=async e=>{e.preventDefault();const id=$("playerId").value,b={name:$("playerNameInput").value,team:$("playerTeamInput").value,number:$("playerNumberInput").value,max_parents:Number($("playerMaxParentsInput").value||2),active:$("playerActiveInput").checked};try{await api(id?`/api/admin/players/${id}`:"/api/admin/players",{method:id?"PUT":"POST",body:JSON.stringify(b)});playerDialog.close();toast("球員已儲存");await Promise.all([loadPlayers(),loadDashboard()])}catch(e){toast(e.message)}};

async function loadParents() {
  cache.parents = await api("/api/admin/parents");

  $("parentTable").innerHTML = `
    <div class="tableWrap">
      <table>
        <thead>
          <tr>
            <th>家長</th>
            <th>電話</th>
            <th>LINE User ID</th>
            <th>綁定球員</th>
            <th>管理權限</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          ${cache.parents.map(p => `
            <tr>
              <td><strong>${p.display_name}</strong></td>
              <td>${p.phone || "-"}</td>
              <td><code>${p.line_user_id || "-"}</code></td>
              <td>
                ${
                  (p.players || []).length
                    ? (p.players || []).map(x =>
                        `<span class="tag">${x.name} / ${x.team}</span>`
                      ).join("")
                    : `<span class="tag amber">尚未綁定</span>`
                }
              </td>
              <td>
                <button class="${p.is_admin?'adminEnabled':'ghost'}"
                        onclick="toggleParentAdmin(${p.id},${p.is_admin?'false':'true'})">
                  ${p.is_admin?'✅ 管理員':'一般家長'}
                </button>
              </td>
              <td>
                <div class="rowActions">
                  <button onclick="openBind(${p.id}, null)">綁定球員</button>
                  ${(p.players || []).map(x => `
                    <button onclick="unbind(${p.id}, ${x.id})">
                      解除 ${x.name}
                    </button>
                  `).join("")}
                  <button onclick="deleteParent(${p.id})">刪除家長</button>
                </div>
              </td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

window.openParent=()=>{$("parentForm").reset();$("bindPlayerInput").innerHTML=`<option value="">先不綁定</option>`+cache.players.filter(p=>p.active).map(p=>`<option value="${p.id}">${p.name}/${p.team}</option>`).join("");parentDialog.showModal()};
$("parentForm").onsubmit=async e=>{e.preventDefault();try{const p=await api("/api/admin/parents",{method:"POST",body:JSON.stringify({display_name:$("parentNameInput").value,line_user_id:$("parentLineInput").value,phone:$("parentPhoneInput").value,is_primary:true})});if($("bindPlayerInput").value)await api("/api/admin/bind",{method:"POST",body:JSON.stringify({parent_id:p.id,player_id:Number($("bindPlayerInput").value)})});parentDialog.close();toast("家長已新增");await Promise.all([loadParents(),loadPlayers(),loadDashboard()])}catch(e){toast(e.message)}};
window.openBind=(pa,pl)=>{$("bindParentSelect").innerHTML=cache.parents.map(x=>`<option value="${x.id}">${x.display_name}</option>`).join("");$("bindPlayerSelect").innerHTML=cache.players.filter(x=>x.active).map(x=>`<option value="${x.id}">${x.name}/${x.team}</option>`).join("");if(pa)$("bindParentSelect").value=pa;if(pl)$("bindPlayerSelect").value=pl;bindDialog.showModal()};
$("bindForm").onsubmit=async e=>{e.preventDefault();try{await api("/api/admin/bind",{method:"POST",body:JSON.stringify({parent_id:Number($("bindParentSelect").value),player_id:Number($("bindPlayerSelect").value)})});bindDialog.close();toast("綁定完成");await Promise.all([loadPlayers(),loadParents(),loadDashboard()])}catch(e){toast(e.message)}};
window.unbind=async(pa,pl)=>{if(!confirm("確定解除綁定？"))return;await api(`/api/admin/bind?parent_id=${pa}&player_id=${pl}`,{method:"DELETE"});await Promise.all([loadPlayers(),loadParents(),loadDashboard()]);toast("已解除綁定")};

function matchRowHtml(index,match={}){const t=match.game_time||"",tbd=!!match.game_time_tbd,o=match.opponent||"";return `<div class="matchRow"><div class="matchNo">第 ${index+1} 場</div><label>比賽時間<input class="matchTime" type="time" value="${t}" ${tbd?"disabled":""}></label><label>對戰對手<input class="matchOpponent" value="${o.replace(/"/g,"&quot;")}" placeholder="例如 KEEP"></label><label class="check"><input class="matchTimeTbd" type="checkbox" ${tbd?"checked":""}> 時間未定</label><button type="button" class="removeMatch" onclick="removeMatchRow(this)">刪除</button></div>`}
window.addMatchRow=(m={})=>{const r=$("matchRows");r.insertAdjacentHTML("beforeend",matchRowHtml(r.children.length,m));renumberMatchRows()};window.removeMatchRow=b=>{b.closest(".matchRow").remove();renumberMatchRows()};function renumberMatchRows(){[...$("matchRows").children].forEach((r,i)=>r.querySelector(".matchNo").textContent=`第 ${i+1} 場`)}function collectMatches(){return [...document.querySelectorAll(".matchRow")].map(r=>({game_time:r.querySelector(".matchTimeTbd").checked?null:(r.querySelector(".matchTime").value||null),game_time_tbd:r.querySelector(".matchTimeTbd").checked,opponent:r.querySelector(".matchOpponent").value.trim()}))}document.addEventListener("change",e=>{if(e.target.classList.contains("matchTimeTbd")){const r=e.target.closest(".matchRow"),t=r.querySelector(".matchTime");t.disabled=e.target.checked;if(e.target.checked)t.value=""}if(e.target.id==="eventMeetTimeTbdInput"){$("eventMeetTimeInput").disabled=e.target.checked;if(e.target.checked)$("eventMeetTimeInput").value=""}});


window.toggleParentAdmin=async(id,enabled)=>{
  const p=cache.parents.find(x=>Number(x.id)===Number(id));
  const action=enabled?"授予":"取消";
  if(!confirm(`確定要${action}「${p?.display_name||"此家長"}」管理員權限？`))return;

  try{
    await api(`/api/admin/parents/${id}/admin?enabled=${enabled}`,{method:"PUT"});
    toast(enabled?"已授予管理員權限":"已取消管理員權限");
    await loadParents();
  }catch(e){
    toast(e.message);
  }
};

async function loadEvents(){cache.events=await api("/api/admin/events");$("eventTable").innerHTML=`<div class="tableWrap"><table><thead><tr><th>日期</th><th>活動</th><th>類型</th><th>通知對象</th><th>回覆</th><th>出席</th><th>請假</th><th>操作</th></tr></thead><tbody>${cache.events.map(e=>`<tr><td>${e.event_date}</td><td><strong>${e.title}</strong><div>${e.location}</div><div class="muted">集合：${e.meet_time_tbd?"未定":(e.meet_time||"未定")}｜${e.match_count||0} 場</div></td><td><span class="tag">${e.event_type==="game"?"比賽":e.event_type==="practice"?"練球":"活動"}</span></td><td>${e.invited} 位球員</td><td>${e.survey_enabled===false?'<span class="tag green">只公告</span>':`${e.replied}/${e.invited} <span class="tag ${Number(e.replied)<Number(e.invited)?"amber":"green"}">${Number(e.invited)-Number(e.replied)} 未回覆</span>`}</td><td>${e.attend}</td><td>${e.leave}</td><td><div class="rowActions"><button onclick="viewEvent(${e.id})">統計 / 通知</button><button onclick="editEvent(${e.id})">編輯</button><button onclick="deleteEvent(${e.id}, '${e.title.replace(/'/g, "\\'")}')">刪除</button></div></td></tr>`).join("")}</tbody></table></div>`}
let eventSelectedPlayerIds=new Set();
function eventPlayerTeams(){return [...new Set(cache.players.filter(p=>p.active).map(p=>p.team).filter(Boolean))].sort((a,b)=>String(a).localeCompare(String(b),"zh-Hant",{numeric:true}));}
function updateEventPlayerSelectedCount(){
  const el=$("eventPlayerSelectedCount");
  if(el)el.textContent=`已選擇：${eventSelectedPlayerIds.size} 人`;
}
function renderEventPlayerTeamFilter(){
  const f=$("eventPlayerTeamFilter");
  if(!f)return;
  const current=f.value||"all";
  f.innerHTML=`<option value="all">全部組別</option>`+eventPlayerTeams().map(t=>`<option value="${String(t).replace(/&/g,"&amp;").replace(/"/g,"&quot;")}">${t}</option>`).join("");
  f.value=[...f.options].some(o=>o.value===current)?current:"all";
}
function renderEventPlayers(sel=null){
  if(sel!==null)eventSelectedPlayerIds=new Set(sel.map(Number));
  renderEventPlayerTeamFilter();
  const team=$("eventPlayerTeamFilter")?.value||"all";
  const players=cache.players.filter(p=>p.active&&(team==="all"||String(p.team)===team)).sort((a,b)=>{const an=Number(a.number),bn=Number(b.number),av=String(a.number??"").trim(),bv=String(b.number??"").trim();if(av&&bv&&Number.isFinite(an)&&Number.isFinite(bn)&&an!==bn)return an-bn;if(av&&!bv)return -1;if(!av&&bv)return 1;const c=av.localeCompare(bv,"zh-Hant",{numeric:true,sensitivity:"base"});return c||String(a.name||"").localeCompare(String(b.name||""),"zh-Hant",{numeric:true});});
  $("eventPlayerChoices").innerHTML=players.map(p=>`<label class="choice"><input type="checkbox" value="${p.id}" ${eventSelectedPlayerIds.has(Number(p.id))?"checked":""}> ${p.name}/${p.team}${p.number?` #${p.number}`:""}</label>`).join("")||'<div class="muted">此分組沒有球員</div>';
  updateEventPlayerSelectedCount();
}
$("eventPlayerTeamFilter")?.addEventListener("change",()=>renderEventPlayers());
document.addEventListener("change",e=>{
  if(e.target.matches("#eventPlayerChoices input[type=checkbox]")){
    const id=Number(e.target.value);
    if(e.target.checked)eventSelectedPlayerIds.add(id);else eventSelectedPlayerIds.delete(id);
    updateEventPlayerSelectedCount();
  }
});
window.toggleAllPlayers=v=>{
  document.querySelectorAll("#eventPlayerChoices input").forEach(x=>{
    x.checked=v;
    const id=Number(x.value);
    if(v)eventSelectedPlayerIds.add(id);else eventSelectedPlayerIds.delete(id);
  });
  updateEventPlayerSelectedCount();
};
window.openEvent=()=>{$("adminEventForm").reset();$("eventMealEnabledInput").checked=false;$("editEventId").value="";$("eventDialogTitle").textContent="建立活動 / 比賽";$("eventStatusLabel").classList.add("hidden");$("eventMeetTimeInput").value="";$("eventMeetTimeInput").disabled=false;$("eventMeetTimeTbdInput").checked=false;$("matchRows").innerHTML="";addMatchRow();renderEventPlayers([]);eventDialog.showModal()};
window.editEvent=async id=>{try{const d=await api(`/api/admin/events/${id}`),e=d.event;$("editEventId").value=e.id;$("eventDialogTitle").textContent="編輯活動 / 比賽";$("eventTitleInput").value=e.title;$("eventDateInput").value=e.event_date;$("eventDeadlineInput").value=e.response_deadline||"";$("eventLocationInput").value=e.location;$("eventTypeInput").value=e.event_type;$("eventNoticeOnlyInput").checked=e.survey_enabled===false;$("eventMealEnabledInput").checked=!!e.meal_enabled;$("eventStatusInput").value=e.status;$("eventStatusLabel").classList.remove("hidden");$("eventMeetTimeTbdInput").checked=!!e.meet_time_tbd;$("eventMeetTimeInput").disabled=!!e.meet_time_tbd;$("eventMeetTimeInput").value=e.meet_time||"";$("matchRows").innerHTML="";(d.matches||[]).forEach(m=>addMatchRow(m));if(!(d.matches||[]).length)addMatchRow();renderEventPlayers(d.players.map(x=>x.id));eventDialog.showModal()}catch(e){toast(e.message)}};
$("adminEventForm").onsubmit=async e=>{e.preventDefault();const id=$("editEventId").value,b={title:$("eventTitleInput").value,event_date:$("eventDateInput").value,location:$("eventLocationInput").value,event_type:$("eventTypeInput").value,survey_enabled:!$("eventNoticeOnlyInput").checked,meal_enabled:$("eventMealEnabledInput").checked,response_deadline:$("eventDeadlineInput").value||null,meet_time:$("eventMeetTimeTbdInput").checked?null:($("eventMeetTimeInput").value||null),meet_time_tbd:$("eventMeetTimeTbdInput").checked,matches:collectMatches(),player_ids:[...eventSelectedPlayerIds]};if(id)b.status=$("eventStatusInput").value;try{await api(id?`/api/admin/events/${id}`:"/api/admin/events",{method:id?"PUT":"POST",body:JSON.stringify(b)});eventDialog.close();toast("活動已儲存");await Promise.all([loadEvents(),loadDashboard()])}catch(e){toast(e.message)}};

async function loadTargets(mode="all"){if(!currentEventId)return;const primary=$("primaryOnly").checked,d=await api(`/api/admin/events/${currentEventId}/notification-targets?mode=${mode}&primary_only=${primary}`);$("notifyTargets").innerHTML=`<div><strong>${mode==="unanswered"?"未回覆提醒":"本次通知"}：${d.recipient_count} 位 LINE 家長</strong></div><div class="recipientList">${d.recipients.map(r=>`<span class="tag green">${r.parent_name}｜${r.players.map(p=>p.name).join("、")}</span>`).join("")||'<span class="tag amber">沒有可通知家長</span>'}</div>${d.missing_count?`<div class="missingBox">⚠️ ${d.missing_count} 筆缺少可用 LINE User ID，無法推播。</div>`:""}`}
async function loadLogs(){const logs=await api(`/api/admin/events/${currentEventId}/notification-logs`);$("notifyLogs").innerHTML=`<div class="tableWrap"><table><thead><tr><th>時間</th><th>類型</th><th>家長</th><th>球員</th><th>結果</th></tr></thead><tbody>${logs.map(x=>`<tr><td>${new Date(x.sent_at).toLocaleString("zh-TW")}</td><td>${x.notification_type==="reminder"?"提醒":"通知"}</td><td>${x.parent_name||"-"}</td><td>${x.player_name||"-"}</td><td><span class="tag ${x.status==="sent"?"green":"red"}">${x.status==="sent"?"成功":"失敗"}</span>${x.error_message?`<div>${x.error_message}</div>`:""}</td></tr>`).join("")||'<tr><td colspan="5">尚無通知紀錄</td></tr>'}</tbody></table></div>`}

function attendanceReplyTime(row){
  if(!row?.attendance_status)return "";
  const raw=row.updated_at;
  // PostgreSQL TIMESTAMPTZ must include a zone; never guess a local time.
  if(typeof raw!=="string" || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw))return "時間未記錄";
  const date=new Date(raw);
  if(!Number.isFinite(date.getTime()))return "時間未記錄";
  const parts=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{
    timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit",
    hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"
  }).formatToParts(date).map(p=>[p.type,p.value]));
  return `${parts.year}/${parts.month}/${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

window.viewEvent=async id=>{try{currentEventId=id;const d=await api(`/api/admin/events/${id}`);$("eventDetailTitle").textContent=`${d.event.event_date}｜${d.event.title}`;const matchInfo=(d.matches||[]).map((m,i)=>`<span class="tag">第${i+1}場 ${m.game_time_tbd?"未定":(m.game_time||"未定")} vs ${m.opponent||"未定"}</span>`).join("");const isSurvey=d.event.survey_enabled!==false;const replied=d.players.filter(x=>x.attendance_status).length,attend=d.players.filter(x=>x.attendance_status==="attend").length,leave=d.players.filter(x=>x.attendance_status==="leave").length,pending=d.players.length-replied;$("eventSummary").innerHTML=(isSurvey?[["集合",d.event.meet_time_tbd?"未定":(d.event.meet_time||"未定")],["出席",attend],["請假",leave],["未回覆",pending],...(d.event.meal_enabled?[["訂餐總份數",d.players.reduce((n,p)=>n+Number(p.player_meals||0)+Number(p.parent_meals||0),0)],["球員餐",d.players.reduce((n,p)=>n+Number(p.player_meals||0),0)],["家長餐",d.players.reduce((n,p)=>n+Number(p.parent_meals||0),0)]]:[])]:[["類型","只公告"],["通知對象",d.players.length+" 人"]]).map(x=>`<div class="stat"><div class="l">${x[0]}</div><div class="k">${x[1]}</div></div>`).join("");$("eventDetailBody").innerHTML=`<div class="panel"><strong>比賽場次</strong><div class="recipientList">${matchInfo||"<span class=\"tag amber\">尚未設定場次</span>"}</div></div><div class="tableWrap"><table><thead><tr><th>球員</th><th>組別</th><th>回覆</th><th>出席方式 / 備註</th><th>請假原因</th>${d.event.meal_enabled?"<th>球員餐</th><th>家長餐</th>":""}</tr></thead><tbody>${d.players.map(p=>`<tr><td><strong>${p.name}</strong></td><td>${p.team}</td><td><select class="adminAttendanceSelect" data-player-id="${p.id}" data-version="${p.version||0}" aria-label="修改 ${escapeHtml(p.name)} 出席狀態"><option value="" ${!p.attendance_status?"selected":""}>未回覆</option><option value="attend" ${p.attendance_status==="attend"?"selected":""}>出席</option><option value="leave" ${p.attendance_status==="leave"?"selected":""}>請假</option><option value="maybe" ${p.attendance_status==="maybe"?"selected":""}>未確定</option></select>${p.attendance_status?`<div class="muted" style="font-size:12px;white-space:nowrap;margin-top:4px">登記時間：${escapeHtml(attendanceReplyTime(p))}</div>`:""}</td><td>${p.attendance_status==="attend"&&d.event.event_type==="practice"&&p.practice_duration==="morning_leave"?'<span class="tag amber">下午出席</span>':p.attendance_status==="attend"&&d.event.event_type==="practice"&&p.practice_duration==="afternoon_leave"?'<span class="tag amber">上午出席</span>':p.attendance_status==="attend"&&d.event.event_type==="practice"&&p.practice_duration==="half"?'<span class="tag amber">半天（舊資料）</span>':p.attendance_status==="attend"?'<span class="tag green">出席</span>':p.attendance_status==="leave"?'<span class="tag red">請假</span>':p.attendance_status==="maybe"?'<span class="tag amber">未確定</span>':'<span class="tag amber">未回覆</span>'}</td><td>${p.attendance_status==="attend"?(d.event.event_type==="practice"?(p.practice_duration==="morning_leave"?"下午出席":p.practice_duration==="afternoon_leave"?"上午出席":p.practice_duration==="half"?"半天（舊資料）":"出席"):(p.attendance_note||"-")):"-"}</td><td>${p.leave_reason||"-"}</td>${d.event.meal_enabled?`<td>${Number(p.player_meals||0)}</td><td>${Number(p.parent_meals||0)}</td>`:""}</tr>`).join("")}</tbody></table></div>`;$("primaryOnly").checked=false;$("notifyPendingBtn").classList.toggle("hidden",!isSurvey);await Promise.all([loadTargets("all"),loadLogs()]);eventDetailDialog.showModal()}catch(e){toast(e.message)}};
document.addEventListener("change",async e=>{
  const select=e.target.closest(".adminAttendanceSelect");
  if(!select)return;
  const playerId=Number(select.dataset.playerId), status=select.value||null;
  const original=select.querySelector("option[selected]")?.value||"";
  select.disabled=true;
  try{
    await api(`/api/admin/events/${currentEventId}/attendance`,{
      method:"PUT",body:JSON.stringify({player_id:playerId,attendance_status:status,
        expected_version:Number(select.dataset.version||0)})
    });
    toast("出席狀態已更新，家長 APP 重新整理後同步顯示");
    await Promise.all([viewEvent(currentEventId),loadEvents(),loadDashboard()]);
  }catch(err){select.value=original;toast(err.message);select.disabled=false;}
});
$("primaryOnly").onchange=()=>loadTargets("all");
$("notifyAllBtn").onclick=async()=>{await loadTargets("all");if(!confirm("確定發送 LINE 比賽通知？"))return;try{const r=await api(`/api/admin/events/${currentEventId}/notify`,{method:"POST",body:JSON.stringify({mode:"all",primary_only:$("primaryOnly").checked})});toast(`LINE 通知：成功 ${r.sent}、失敗 ${r.failed}`);await loadLogs()}catch(e){toast(e.message)}};
$("notifyPendingBtn").onclick=async()=>{await loadTargets("unanswered");if(!confirm("確定只提醒尚未回覆的家長？"))return;try{const r=await api(`/api/admin/events/${currentEventId}/notify`,{method:"POST",body:JSON.stringify({mode:"unanswered",primary_only:$("primaryOnly").checked})});toast(`提醒：成功 ${r.sent}、失敗 ${r.failed}`);await Promise.all([loadTargets("unanswered"),loadLogs()])}catch(e){toast(e.message)}};

function paymentGroupKey(p){return JSON.stringify([p.title||"",Number(p.amount)||0,p.due_date||"",p.note||""])}
function paymentStatusText(s){return s==="paid"?"已繳":s==="pending"?"待確認":"未繳"}
function paymentMethodText(m){return m==="cash"?"現場繳交":m==="transfer"?"轉帳匯款":"-"}

let deletingPaymentGroup=false;
function paymentGroupById(id){
  const p=cache.payments.find(x=>String(x.id)===String(id));
  return p?cache.payments.filter(x=>paymentGroupKey(x)===paymentGroupKey(p)):[];
}
window.openPaymentGroupById=id=>{
  const rows=paymentGroupById(id);
  if(rows.length)openPaymentGroup(paymentGroupKey(rows[0]));
};
window.exportPaymentGroupById=id=>{
  const rows=paymentGroupById(id);
  if(rows.length)return exportPaymentsExcel(rows[0]);
};
window.deletePaymentGroup=async id=>{
  if(deletingPaymentGroup)return;
  const rows=paymentGroupById(id);
  if(!rows.length)return toast("找不到繳費項目，請重新載入");
  const p=rows[0], paid=rows.filter(x=>x.status==="paid").length,
    pending=rows.filter(x=>x.status==="pending").length;
  if(rows.some(x=>!Number.isSafeInteger(Number(x.id))||!Number.isInteger(Number(x.version))||Number(x.version)<1))
    return toast("繳費資料缺少版本，請重新載入");
  if(!confirm(`確定整筆刪除「${p.title}」？\n每人金額：${fmtMoney(p.amount)}\n期限：${p.due_date||"未設定"}\n備註：${p.note||"無"}\n共 ${rows.length} 筆（已繳 ${paid}、待確認 ${pending}、未繳 ${rows.length-paid-pending}）。\n包含所有上述繳費紀錄，刪除後無法復原。`))return;
  let reason="";
  if(paid){
    const value=prompt("此項目包含已繳紀錄，請輸入刪除原因（取消即不刪除）：");
    if(value===null)return;
    reason=value.trim();
    if(!reason)return toast("須填寫刪除原因");
    if(reason.length>2000)return toast("刪除原因過長");
  }
  deletingPaymentGroup=true;
  try{
    const r=await api("/api/admin/payments/delete-group",{method:"POST",body:JSON.stringify({
      title:p.title||"",amount:Number(p.amount),due_date:p.due_date||"",note:p.note||"",
      expected_versions:Object.fromEntries(rows.map(x=>[String(x.id),Number(x.version)])),reason
    })});
    const dialog=$("paymentDetailDialog");
    if(dialog?.open)dialog.close();
    toast(`已整筆刪除：${r.deleted_count} 筆`);
    try{await Promise.all([loadPayments(),loadDashboard()])}
    catch(e){toast("刪除成功，請重新整理畫面")}
  }catch(e){toast(e.message)}
  finally{deletingPaymentGroup=false}
};

async function loadPayments(){
 cache.payments=await api("/api/admin/payments");const groups=new Map();
 cache.payments.forEach(p=>{const k=paymentGroupKey(p);if(!groups.has(k))groups.set(k,{key:k,title:p.title,amount:p.amount,due_date:p.due_date,note:p.note||"",rows:[]});groups.get(k).rows.push(p)});
 const gs=[...groups.values()];
 $("paymentTable").innerHTML=gs.length?`<div class="tableWrap"><table><thead><tr><th>繳費項目</th><th>金額</th><th>期限</th><th>人數</th><th>已繳</th><th>待確認</th><th>未繳</th><th>操作</th></tr></thead><tbody>${gs.map(g=>{const a=g.rows.filter(x=>x.status==="paid").length,b=g.rows.filter(x=>x.status==="pending").length,c=g.rows.filter(x=>x.status==="unpaid").length;return `<tr><td><strong>${escapeHtml(g.title)}</strong>${g.note?`<div class="muted">${escapeHtml(g.note)}</div>`:""}</td><td>${fmtMoney(g.amount)}</td><td>${g.due_date||"-"}</td><td>${g.rows.length}</td><td><span class="tag green">${a}</span></td><td><span class="tag amber">${b}</span></td><td><span class="tag red">${c}</span></td><td><div class="rowActions"><button onclick="openPaymentGroupById(${Number(g.rows[0].id)})">查看個人細項</button><button class="ghost" onclick="exportPaymentGroupById(${Number(g.rows[0].id)})">⬇️ 匯出 Excel</button><button type="button" class="ghost" style="color:#b91c1c" onclick="deletePaymentGroup(${Number(g.rows[0].id)})">整筆刪除</button></div></td></tr>`}).join("")}</tbody></table></div>`:`<div class="card">目前沒有繳費項目</div>`;
}
window.openPaymentGroup=key=>{const rows=cache.payments.filter(p=>paymentGroupKey(p)===key);if(!rows.length)return;const p=rows[0],a=rows.filter(x=>x.status==="paid").length,b=rows.filter(x=>x.status==="pending").length,c=rows.filter(x=>x.status==="unpaid").length;
 $("paymentDetailTitle").textContent=p.title;$("paymentDetailSummary").innerHTML=[["金額",fmtMoney(p.amount)],["期限",p.due_date||"-"],["已繳",a],["待確認",b],["未繳",c]].map(x=>`<div class="stat"><div class="l">${x[0]}</div><div class="k">${x[1]}</div></div>`).join("");
 $("paymentDetailTable").innerHTML=`<div class="tableWrap"><table><thead><tr><th>球員</th><th>組別</th><th>繳費方式</th><th>繳交/轉帳日期</th><th>帳號後五碼</th><th>狀態</th><th>操作</th></tr></thead><tbody>${rows.map(x=>`<tr><td><strong>${escapeHtml(x.player_name)}</strong></td><td>${escapeHtml(x.team||"")}</td><td>${paymentMethodText(x.payment_method)}</td><td>${x.transfer_date||"-"}</td><td>${x.payment_method==="transfer"?(x.transfer_account_last5||"-"):"-"}</td><td><span class="tag ${x.status==="paid"?"green":x.status==="pending"?"amber":"red"}">${paymentStatusText(x.status)}</span></td><td><div class="rowActions"><button onclick="setPayment(${x.id},'paid')">已繳</button><button onclick="setPayment(${x.id},'pending')">待確認</button><button onclick="setPayment(${x.id},'unpaid')">未繳</button><button onclick="deletePayment(${x.id})">刪除</button></div></td></tr>`).join("")}</tbody></table></div>`;
 $("exportPaymentGroupBtn").onclick=()=>exportPaymentsExcel(p);paymentDetailDialog.showModal()};
async function downloadAdminFile(url,name){const r=await fetch(url,{credentials:"same-origin"});if(!r.ok){let m="匯出失敗";try{m=(await r.json()).detail||m}catch{}throw new Error(m)}const b=await r.blob(),a=document.createElement("a");a.href=URL.createObjectURL(b);a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
window.exportPaymentGroupByKey=async key=>{
 const rows=cache.payments.filter(p=>paymentGroupKey(p)===key);
 if(!rows.length)return toast("找不到繳費項目");
 await exportPaymentsExcel(rows[0]);
};
window.exportPaymentsExcel=async p=>{const q=new URLSearchParams({title:p.title,amount:String(p.amount),due_date:p.due_date||"",note:p.note||""});try{await downloadAdminFile(`/api/admin/payments/export.xlsx?${q}`,"繳費明細.xlsx")}catch(e){toast(e.message)}};

function updatePaymentTargetUI(){
  const type=$("paymentTargetType").value;
  $("paymentTeamWrap").classList.toggle("hidden",type!=="team");
  $("paymentPlayerWrap").classList.toggle("hidden",type!=="player");
}
$("paymentTargetType").onchange=updatePaymentTargetUI;

window.openPayment=()=>{
  $("paymentForm").reset();

  $("paymentPlayerInput").innerHTML=cache.players
    .filter(p=>p.active)
    .map(p=>`<option value="${p.id}">${p.name}/${p.team}</option>`)
    .join("");

  $("paymentTargetType").value="all";
  updatePaymentTargetUI();

  paymentDialog.showModal();
};
$("paymentForm").onsubmit=async e=>{
  e.preventDefault();

  try{
    const targetType=$("paymentTargetType").value;
    let targetValue=null;

    let targetValues=[];

    if(targetType==="team"){
      targetValues=[...document.querySelectorAll('input[name="paymentTeam"]:checked')].map(x=>x.value);
      if(!targetValues.length){
        toast("請至少選擇一個組別");
        return;
      }
    }else if(targetType==="player"){
      targetValue=$("paymentPlayerInput").value;
    }

    const r=await api("/api/admin/payments/batch",{
      method:"POST",
      body:JSON.stringify({
        target_type:targetType,
        target_value:targetValue,
        target_values:targetValues,
        title:$("paymentTitleInput").value,
        amount:Number($("paymentAmountInput").value),
        due_date:$("paymentDueInput").value||null,
        status:"unpaid",
        note:$("paymentNoteInput").value
      })
    });

    paymentDialog.close();
    toast(`收費已建立，共 ${r.created_count} 位球員`);

    await Promise.all([
      loadPayments(),
      loadDashboard()
    ]);
  }catch(e){
    toast(e.message);
  }
};
window.setPayment=async(id,status)=>{try{await api(`/api/admin/payments/${id}/status?status=${status}&expected_version=${cache.payments.find(p=>Number(p.id)===Number(id))?.version}&reason=${encodeURIComponent(status!=="paid"?(prompt("若修正已繳資料，請輸入原因")||""):"")}`,{method:"PUT"});toast("狀態已更新");await Promise.all([loadPayments(),loadDashboard()])}catch(e){toast(e.message)}};


window.deletePayment = async (id) => {
  const p = cache.payments.find(x => Number(x.id) === Number(id));

  if (!p) {
    toast("找不到繳費資料");
    return;
  }

  const msg =
    `確定要刪除這筆繳費項目嗎？\n\n` +
    `球員：${p.player_name} / ${p.team}\n` +
    `項目：${p.title}\n` +
    `金額：${fmtMoney(p.amount)}\n` +
    `狀態：${p.status === "paid" ? "已繳" : p.status === "pending" ? "待確認" : "未繳"}\n\n` +
    `刪除後無法復原。`;

  if (!confirm(msg)) return;

  try {
    await api(`/api/admin/payments/${id}?expected_version=${p.version}&reason=${encodeURIComponent(p.status==='paid'?(prompt('刪除已繳資料，請輸入原因')||''):'')}`, {
      method: "DELETE"
    });

    toast(`已刪除繳費項目：${p.title}`);

    await Promise.all([
      loadPayments(),
      loadDashboard()
    ]);
  } catch (e) {
    toast(e.message);
  }
};


function updateMessageTargetUI(){
  const type=$("messageTargetType").value;
  $("messageTeamWrap").classList.toggle("hidden",type!=="team");
  $("messageParentWrap").classList.toggle("hidden",type!=="parent");
  previewMessageRecipients();
}

function selectedMessageTargets(){
  const type=$("messageTargetType").value;
  if(type==="team"){
    return [...document.querySelectorAll('input[name="messageTeam"]:checked')].map(x=>x.value);
  }
  if(type==="parent"){
    return [...document.querySelectorAll('input[name="messageParent"]:checked')].map(x=>x.value);
  }
  return [];
}

async function previewMessageRecipients(){
  if(!$("messageTargetType"))return;
  const type=$("messageTargetType").value;
  const values=selectedMessageTargets();

  if((type==="team"||type==="parent")&&!values.length){
    $("messageRecipientCount").textContent="預計發送：0 位家長";
    $("messageRecipientNames").innerHTML="";
    return;
  }

  try{
    const d=await api(`/api/admin/messages/preview?target_type=${encodeURIComponent(type)}&target_values=${encodeURIComponent(values.join(","))}`);
    $("messageRecipientCount").textContent=`預計發送：${d.recipient_count} 位家長`;
    $("messageRecipientNames").innerHTML=
      d.recipients.slice(0,30).map(x=>`<span class="tag">${x.display_name}</span>`).join("")+
      (d.recipient_count>30?`<span class="tag amber">另 ${d.recipient_count-30} 位</span>`:"");
  }catch(e){
    $("messageRecipientCount").textContent="無法取得發送對象";
    $("messageRecipientNames").innerHTML="";
  }
}

async function loadMessageLogs(){
  const rows=await api("/api/admin/messages/logs?limit=50");

  $("messageLogs").innerHTML=rows.map(x=>{
    const text=(x.message_text||"").replace(/\s+/g," ").trim();
    const preview=text.length>70?text.slice(0,70)+"…":text;
    const target=x.target_label||(
      x.target_type==="all"?"全部家長":
      x.target_type==="team"?"依組別":
      "指定家長"
    );

    return `
      <div class="messageSummaryCard">
        <div class="messageSummaryTop">
          <strong>${escapeHtml(target)}</strong>
          <span class="messageSummaryTime">${new Date(x.sent_at).toLocaleString("zh-TW")}</span>
        </div>

        <div class="messageSummaryText">${escapeHtml(preview)}</div>

        <div class="messageSummaryStats">
          <span class="tag">收件 ${x.recipient_count}</span>
          <span class="tag green">成功 ${x.sent_count}</span>
          ${Number(x.failed_count)>0
            ? `<span class="tag red">失敗 ${x.failed_count}</span>`
            : ""}
        </div>
      </div>`;
  }).join("") || `<div class="muted">尚無發送紀錄</div>`;
}

async function loadMessages(){
  if(!cache.parents.length)await loadParents();

  $("messageParentChoices").innerHTML=cache.parents.map(p=>`
    <label class="check parentChoice">
      <input type="checkbox" name="messageParent" value="${p.id}">
      ${p.display_name}
      ${(p.players||[]).length?`<span class="muted">(${p.players.map(x=>x.name).join("、")})</span>`:""}
    </label>`).join("");

  updateMessageTargetUI();
  await loadMessageLogs();await loadLineQuota();
}

$("messageTargetType").onchange=updateMessageTargetUI;

document.addEventListener("change",e=>{
  if(e.target.name==="messageTeam"||e.target.name==="messageParent"){
    previewMessageRecipients();
  }
});

$("messageText").addEventListener("input",()=>{
  $("messageCharCount").textContent=$("messageText").value.length;
});

$("sendMessageBtn").onclick=async()=>{
  const type=$("messageTargetType").value;
  const values=selectedMessageTargets();
  const message=$("messageText").value.trim();

  if(!message)return toast("請輸入訊息內容");
  if((type==="team"||type==="parent")&&!values.length){
    return toast(type==="team"?"請至少選擇一個組別":"請至少選擇一位家長");
  }

  await previewMessageRecipients();

  if(!confirm(`${$("messageRecipientCount").textContent}\n\n訊息內容：\n${message}\n\n確定發送？`))return;

  try{
    $("sendMessageBtn").disabled=true;
    $("sendMessageBtn").textContent="發送中...";

    const r=await api("/api/admin/messages/send",{
      method:"POST",
      body:JSON.stringify({
        target_type:type,
        target_values:values,
        message,
        announcement_title:$("announcementTitle").value.trim(),
        save_as_announcement:$("saveAsAnnouncement").checked
      })
    });

    toast(`發送完成：成功 ${r.sent}、失敗 ${r.failed}`);
    $("messageText").value="";$("announcementTitle").value="";
    $("messageCharCount").textContent="0";
    await loadMessageLogs();
  }catch(e){
    toast(e.message);
  }finally{
    $("sendMessageBtn").disabled=false;
    $("sendMessageBtn").textContent="📨 發送 LINE 訊息";
  }
};



let activeConversationUserId=null;

async function loadConversations(){
  if(!$("conversationList"))return;

  try{
    const rows=await api("/api/admin/messages/conversations");

    $("conversationList").innerHTML=rows.map(r=>{
      const players=(r.players||[]).map(p=>`${p.name}/${p.team}`).join("、");
      const unread=Number(r.unread_count||0);

      return `
        <button class="conversationItem ${activeConversationUserId===r.line_user_id?"active":""}"
                onclick="openConversation('${r.line_user_id}')">
          <div class="conversationItemTop">
            <strong>${r.display_name}</strong>
            ${unread?`<span class="unreadBadge">${unread}</span>`:""}
          </div>
          <div class="muted">${players||"尚未綁定球員"}</div>
          <div class="conversationTime">${new Date(r.last_message_at).toLocaleString("zh-TW")}</div>
        </button>`;
    }).join("") || `<div class="muted">目前沒有家長回覆</div>`;

  }catch(e){
    $("conversationList").innerHTML=`<div class="error">${e.message}</div>`;
  }
}

window.openConversation=async(lineUserId)=>{
  try{
    activeConversationUserId=lineUserId;

    await api(`/api/admin/messages/conversation/${encodeURIComponent(lineUserId)}/read`,{
      method:"POST"
    });

    const d=await api(`/api/admin/messages/conversation/${encodeURIComponent(lineUserId)}`);

    $("conversationEmpty").classList.add("hidden");
    $("conversationDetail").classList.remove("hidden");

    $("conversationParentName").textContent=d.parent?.display_name||"未登錄 LINE 使用者";
    $("conversationPlayers").innerHTML=
      (d.players||[]).map(p=>`<span class="tag">${p.name}/${p.team}</span>`).join("") ||
      `<span class="tag amber">尚未綁定球員</span>`;

    $("conversationMessages").innerHTML=(d.messages||[]).map(m=>{
      const outgoing=m.direction==="out";
      const body=m.message_type==="text"
        ? (m.message_text||"")
        : `[${m.message_type} 訊息]`;

      return `
        <div class="chatRow ${outgoing?"out":"in"}">
          <div class="chatBubble">
            <div class="chatText">${escapeHtml(body).replace(/\n/g,"<br>")}</div>
            <div class="chatMeta">
              ${new Date(m.message_at).toLocaleString("zh-TW")}
              ${outgoing&&m.status?` · ${m.status==="sent"?"已送出":"失敗"}`:""}
            </div>
          </div>
        </div>`;
    }).join("");

    $("conversationMessages").scrollTop=$("conversationMessages").scrollHeight;

    await loadConversations();

  }catch(e){
    toast(e.message);
  }
};

function escapeHtml(text){
  return String(text??"")
    .replaceAll("&","&amp;")
    .replaceAll("<","&lt;")
    .replaceAll(">","&gt;")
    .replaceAll('"',"&quot;")
    .replaceAll("'","&#039;");
}

$("conversationReplyBtn").onclick=async()=>{
  if(!activeConversationUserId){
    return toast("請先選擇家長");
  }

  const message=$("conversationReplyText").value.trim();
  if(!message){
    return toast("請輸入回覆內容");
  }

  try{
    $("conversationReplyBtn").disabled=true;
    $("conversationReplyBtn").textContent="發送中...";

    await api(`/api/admin/messages/conversation/${encodeURIComponent(activeConversationUserId)}/reply`,{
      method:"POST",
      body:JSON.stringify({message})
    });

    $("conversationReplyText").value="";
    toast("已回覆家長");
    await openConversation(activeConversationUserId);

  }catch(e){
    toast(e.message);
  }finally{
    $("conversationReplyBtn").disabled=false;
    $("conversationReplyBtn").textContent="回覆家長";
  }
};

$("refreshConversationsBtn").onclick=loadConversations;




const adminVolunteerBtn=$("adminOpenVolunteerWebApp");
if(adminVolunteerBtn){
  adminVolunteerBtn.onclick=()=>{
    window.open("https://script.google.com/macros/s/AKfycbwRsh7TUzKrHldH5-YJV_wH6JvtNOEu78mx0z0a7wKlMi8-6hwrthgR5DcJLe_A5lQxyw/exec","_blank","noopener,noreferrer");
  };
}



function updateNewAnnouncementTargetUI(){
  const isTeam=$("newAnnouncementTargetType")?.value==="team";
  $("newAnnouncementTeams")?.classList.toggle("hidden",!isTeam);
}

$("newAnnouncementTargetType")?.addEventListener("change",updateNewAnnouncementTargetUI);

$("publishAnnouncementBtn")?.addEventListener("click",async()=>{
  const title=$("newAnnouncementTitle").value.trim();
  const messageText=$("newAnnouncementText").value.trim();
  const targetType=$("newAnnouncementTargetType").value;
  const targetValues=targetType==="team"
    ? [...document.querySelectorAll("#newAnnouncementTeams input:checked")].map(x=>x.value)
    : [];

  if(!messageText){toast("公告內容不可空白");return;}
  if(targetType==="team" && !targetValues.length){toast("請至少選擇一個組別");return;}

  try{
    await api("/api/admin/announcements",{
      method:"POST",
      body:JSON.stringify({title,message_text:messageText,target_type:targetType,target_values:targetValues,active:true})
    });
    $("newAnnouncementTitle").value="";
    $("newAnnouncementText").value="";
    document.querySelectorAll("#newAnnouncementTeams input").forEach(x=>x.checked=false);
    $("newAnnouncementTargetType").value="all";
    updateNewAnnouncementTargetUI();
    toast("App 公告已發布");
    await loadAdminAnnouncements();
  }catch(e){toast(e.message);}
});

function adminAnnouncementTarget(a){
  if(a.target_type==="all")return "全部家長";
  if(a.target_type==="team")return (a.target_values||[]).join("、")||"依組別";
  return "指定家長";
}

async function loadAdminAnnouncements(){
  if(!$("adminAnnouncementList"))return;

  const rows=await api("/api/admin/announcements");
  adminAnnouncementCache=Array.isArray(rows)?rows:[];

  $("adminAnnouncementList").innerHTML=(rows||[]).map(a=>{
    const text=(a.message_text||"").replace(/\s+/g," ").trim();
    const preview=text.length>90?text.slice(0,90)+"…":text;

    return `
      <div class="adminAnnouncementCard">
        <div class="adminAnnouncementMain">
          <div class="messageSummaryTop">
            <strong>${escapeHtml(a.title||"球隊通知")}</strong>
            <span class="messageSummaryTime">${new Date(a.created_at).toLocaleString("zh-TW")}</span>
          </div>
          <div class="muted">${escapeHtml(adminAnnouncementTarget(a))}</div>
          <div class="messageSummaryText">${escapeHtml(preview)}</div>
        </div>

        <div class="rowActions">
          <button onclick="openAnnouncementEdit(${a.id})">編輯</button>
          <button onclick="toggleAnnouncement(${a.id},${a.active?'false':'true'})">
            ${a.active?"隱藏":"重新顯示"}
          </button>
          <button onclick="deleteAnnouncement(${a.id})">刪除</button>
        </div>
      </div>`;
  }).join("") || `<div class="muted">尚無 App 公告</div>`;
}


let adminAnnouncementCache=[];

function normalizeAdminAnnouncementTargets(value){
  if(Array.isArray(value)) return value.map(String);
  if(value===null || value===undefined || value==="") return [];
  if(typeof value==="string"){
    try{
      const parsed=JSON.parse(value);
      if(Array.isArray(parsed)) return parsed.map(String);
    }catch{}
    return value.split(/[、,，/ ]+/).map(x=>x.trim()).filter(Boolean);
  }
  return [];
}

function closeAnnouncementEdit(){
  $("announcementEditModal")?.classList.add("hidden");
}

window.openAnnouncementEdit=async id=>{
  let a=adminAnnouncementCache.find(x=>Number(x.id)===Number(id));

  if(!a){
    const rows=await api("/api/admin/announcements");
    adminAnnouncementCache=Array.isArray(rows)?rows:[];
    a=adminAnnouncementCache.find(x=>Number(x.id)===Number(id));
  }

  if(!a){
    toast("找不到公告");
    return;
  }

  $("editAnnouncementId").value=a.id;
  $("editAnnouncementTitle").value=a.title||"";
  $("editAnnouncementText").value=a.message_text||"";
  $("editAnnouncementTargetType").value=a.target_type||"all";
  $("editAnnouncementActive").checked=a.active!==false;

  const targets=normalizeAdminAnnouncementTargets(a.target_values);
  document.querySelectorAll("#editAnnouncementTeams input[type=checkbox]").forEach(cb=>{
    cb.checked=targets.includes(cb.value);
  });

  updateAnnouncementEditTargetUI();
  $("announcementEditModal").classList.remove("hidden");
};

function updateAnnouncementEditTargetUI(){
  const type=$("editAnnouncementTargetType")?.value;
  $("editAnnouncementTeams")?.classList.toggle("hidden",type!=="team");

  // 指定家長公告保留原本 target_values，避免編輯文字時意外改掉收件人。
  const select=$("editAnnouncementTargetType");
  if(select){
    const parentOption=[...select.options].find(o=>o.value==="parent");
    if(parentOption) parentOption.disabled=select.value!=="parent";
  }
}

$("editAnnouncementTargetType")?.addEventListener("change",updateAnnouncementEditTargetUI);

document.querySelectorAll("[data-close-announcement-edit]").forEach(el=>{
  el.addEventListener("click",closeAnnouncementEdit);
});

$("saveAnnouncementEditBtn")?.addEventListener("click",async()=>{
  const id=Number($("editAnnouncementId").value);
  const existing=adminAnnouncementCache.find(x=>Number(x.id)===id);

  const targetType=$("editAnnouncementTargetType").value;
  let targetValues=[];

  if(targetType==="team"){
    targetValues=[...document.querySelectorAll("#editAnnouncementTeams input:checked")]
      .map(cb=>cb.value);
  }else if(targetType==="parent"){
    targetValues=normalizeAdminAnnouncementTargets(existing?.target_values);
  }

  const body={
    title:$("editAnnouncementTitle").value.trim(),
    message_text:$("editAnnouncementText").value.trim(),
    target_type:targetType,
    target_values:targetValues,
    active:$("editAnnouncementActive").checked
  };

  if(!body.message_text){
    toast("公告內容不可空白");
    return;
  }

  if(targetType==="team" && !targetValues.length){
    toast("請至少選擇一個組別");
    return;
  }

  try{
    await api(`/api/admin/announcements/${id}`,{
      method:"PUT",
      body:JSON.stringify(body)
    });
    toast("公告已更新");
    closeAnnouncementEdit();
    await loadAdminAnnouncements();
  }catch(e){
    toast(e.message);
  }
});

window.toggleAnnouncement=async(id,active)=>{
  try{
    await api(`/api/admin/announcements/${id}/active?active=${active}`,{method:"PUT"});
    toast(active?"公告已顯示":"公告已隱藏");
    await loadAdminAnnouncements();
  }catch(e){
    toast(e.message);
  }
};

window.deleteAnnouncement=async id=>{
  if(!confirm("確定永久刪除此 App 公告？LINE 已發出的訊息不會被收回。"))return;

  try{
    await api(`/api/admin/announcements/${id}`,{method:"DELETE"});
    toast("公告已刪除");
    await loadAdminAnnouncements();
  }catch(e){
    toast(e.message);
  }
};

const refreshAnnouncementsBtn=$("refreshAnnouncementsBtn");
if(refreshAnnouncementsBtn)refreshAnnouncementsBtn.onclick=loadAdminAnnouncements;



const embeddedAdmin=new URLSearchParams(location.search).get("embedded")==="1";
if(embeddedAdmin){
  document.body.classList.add("embeddedAdmin");
}

sessionStorage.removeItem("adminToken");api("/api/admin/session").then(r=>{csrfToken=r.csrf_token;showAdmin();return loadAll()}).catch(()=>showLogin());

// === DELETE helpers to add into static/admin.js ===

window.deletePlayer = async (id, name) => {
  const p = cache.players.find(x => Number(x.id) === Number(id));
  const linked = Number(p?.linked_parent_count || 0);

  const msg =
    `確定要永久刪除球員「${name}」嗎？\n\n` +
    `此操作會一併刪除：\n` +
    `• 家長綁定\n` +
    `• 活動名單\n` +
    `• 出席 / 請假紀錄\n` +
    `• 繳費紀錄\n` +
    (linked ? `\n目前綁定家長：${linked} 位\n` : "") +
    `\n此操作無法復原。`;

  if (!confirm(msg)) return;

  try {
    await api(`/api/admin/players/${id}`, {method:"DELETE"});
    toast(`已刪除球員：${name}`);
    await Promise.all([
      loadPlayers(),
      loadParents(),
      loadEvents(),
      loadPayments(),
      loadDashboard()
    ]);
  } catch (e) {
    toast(e.message);
  }
};


window.deleteEvent = async (id, title) => {
  const e = cache.events.find(x => Number(x.id) === Number(id));

  const msg =
    `確定要永久刪除活動「${title}」嗎？\n\n` +
    `日期：${e?.event_date || "-"}\n` +
    `此操作會一併刪除：\n` +
    `• 活動指定球員\n` +
    `• 出席 / 請假紀錄\n` +
    `• LINE 通知紀錄\n\n` +
    `此操作無法復原。`;

  if (!confirm(msg)) return;

  try {
    await api(`/api/admin/events/${id}`, {method:"DELETE"});
    toast(`已刪除活動：${title}`);
    await Promise.all([
      loadEvents(),
      loadDashboard()
    ]);
  } catch (e) {
    toast(e.message);
  }
};



window.deleteParent = async (id) => {
  const p = cache.parents.find(x => Number(x.id) === Number(id));

  if (!p) {
    toast("找不到家長資料");
    return;
  }

  const children = (p.players || [])
    .map(x => `${x.name} / ${x.team}`)
    .join("、");

  let msg = `確定要刪除家長「${p.display_name}」嗎？\n\n`;

  if (children) {
    msg += `目前綁定球員：${children}\n\n`;
  }

  msg +=
    `刪除後會解除此家長與所有球員的綁定。\n` +
    `球員、活動、出席及繳費資料不會被刪除。\n\n` +
    `如果家長之後再次使用 LINE 登入，系統會重新建立帳號，並需要重新輸入球員綁定碼。\n\n` +
    `確定刪除？`;

  if (!confirm(msg)) return;

  try {
    await api(`/api/admin/parents/${id}`, {method: "DELETE"});
    toast(`已刪除家長：${p.display_name}`);

    await Promise.all([
      loadParents(),
      loadPlayers(),
      loadDashboard()
    ]);
  } catch (e) {
    toast(e.message);
  }
};
