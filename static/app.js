
let token=localStorage.getItem("teamToken")||"",config={liff_id:"",mock_login:false},state={parent:null,players:[],playerId:null,events:[],attendance:{},payments:[],contentSeen:{}},pendingCode="",currentEventType="",announcementRowsCache=[],announcementLastSeenBeforeOpen="";
const $=id=>document.getElementById(id),money=n=>new Intl.NumberFormat("zh-TW",{style:"currency",currency:"TWD",maximumFractionDigits:0}).format(Number(n||0));
let refreshingSession=null;
async function api(path,options={},retry=true){
  options.headers={...(options.headers||{}),"Content-Type":"application/json"};
  if(token)options.headers.Authorization=`Bearer ${token}`;
  options.cache="no-store";
  const r=await fetch(path,options);
  if(r.status===401 && retry && localStorage.getItem("teamRefresh")){
    if(!refreshingSession) refreshingSession=fetch("/api/auth/refresh",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({refresh_token:localStorage.getItem("teamRefresh")})}).then(async response=>{
      if(!response.ok){localStorage.removeItem("teamRefresh");localStorage.removeItem("teamToken");token="";throw new Error("請重新登入")}
      const session=await response.json();token=session.access_token;
      localStorage.setItem("teamToken",token);localStorage.setItem("teamRefresh",session.refresh_token);
    }).finally(()=>refreshingSession=null);
    await refreshingSession;return api(path,options,false);
  }
  const data=await r.json();
  if(!r.ok)throw new Error(typeof data.detail==="string"?data.detail:"請檢查輸入或重新整理後重試");
  if(path==="/api/auth/line" && data.refresh_token)localStorage.setItem("teamRefresh",data.refresh_token);
  return data;
}
function toast(m){$("toast").textContent=m;$("toast").classList.add("show");setTimeout(()=>$("toast").classList.remove("show"),1800)}
function showOnly(id){["loading","login","friendship","binding","app"].forEach(x=>$(x).classList.toggle("hidden",x!==id))}
async function finishLogin(accessToken){const r=await api("/api/auth/line",{method:"POST",body:JSON.stringify({access_token:accessToken})});token=r.token;localStorage.setItem("teamToken",token);await loadApp()}
async function ensureLineFriendship(){
  if(config.mock_login && (!config.liff_id || typeof liff==="undefined")) return true;
  if(!config.liff_id || typeof liff==="undefined") return true;

  try{
    const friendship=await liff.getFriendship();
    if(friendship && friendship.friendFlag){
      $("friendshipError").classList.add("hidden");
      return true;
    }
    showOnly("friendship");
    return false;
  }catch(e){
    console.error("getFriendship failed:",e);
    $("friendshipError").textContent="無法確認好友狀態。請確認 LINE Login Channel 已連結『青山社區棒球隊小幫手』。";
    $("friendshipError").classList.remove("hidden");
    showOnly("friendship");
    return false;
  }
}

async function continueAfterFriendCheck(){
  const ok=await ensureLineFriendship();
  if(!ok)return;
  await loadApp();
}

async function start(){
  try{
    config=await api("/api/config");
    if(config.mock_login) $("mockLogin").classList.remove("hidden");

    if(config.liff_id && typeof liff!=="undefined"){
      $("loadingText").textContent="正在啟動 LINE...";
      await liff.init({liffId:config.liff_id});
      if(!liff.isLoggedIn()){
        liff.login({redirectUri:location.href});
        return;
      }
      const accessToken=liff.getAccessToken();
      if(!accessToken) throw new Error("無法取得 LINE access token");
      const r=await api("/api/auth/line",{method:"POST",body:JSON.stringify({access_token:accessToken})});
      token=r.token;
      localStorage.setItem("teamToken",token);
      await continueAfterFriendCheck();
      return;
    }

    if(token){
      try{await loadApp();return}catch{localStorage.removeItem("teamToken");token=""}
    }
    showOnly("login");
  }catch(e){
    console.error(e);
    $("loadingText").textContent=e.message||"LINE 初始化失敗";
    showOnly("login");
  }
}

$("lineLogin").onclick=async()=>{
  try{
    if(!config.liff_id)return toast("尚未設定 LINE_LIFF_ID");
    await liff.init({liffId:config.liff_id});
    if(!liff.isLoggedIn()){liff.login({redirectUri:location.href});return}
    const accessToken=liff.getAccessToken();
    if(!accessToken)throw new Error("無法取得 LINE access token");
    const r=await api("/api/auth/line",{method:"POST",body:JSON.stringify({access_token:accessToken})});
    token=r.token;
    localStorage.setItem("teamToken",token);
    await continueAfterFriendCheck();
  }catch(e){toast("LINE 登入失敗："+e.message)}
};
$("mockLogin").onclick=()=>finishLogin("mock").catch(e=>toast(e.message));$("retryBinding").onclick=()=>loadApp().catch(e=>toast(e.message));

async function loadApp(){
  const me=await api("/api/me");
  state.parent=me.parent;
  state.players=me.players;
  await loadContentSeen();
  updateManagementVisibility();

  if(!state.parent?.is_admin && (me.needs_binding||!state.players.length)){
    $("bindingHello").textContent=`${state.parent.display_name}，登入成功`;
    showOnly("binding");
    return;
  }

  state.playerId=state.players.find(p=>p.id===state.playerId)?.id??state.players[0]?.id??null;
  $("hello").textContent=`${state.parent.display_name}，你好`;
  $("parentName").textContent=state.parent.display_name;
  $("childrenCount").textContent=`${state.players.length} 位`;
  $("playerSelect").innerHTML=state.players.map(p=>`<option value="${p.id}">${p.name}</option>`).join("");
  $("playerSelect").value=state.playerId??"";
  $("playerSelect").disabled=!state.players.length;
  $("playerSelect").onchange=async e=>{state.playerId=Number(e.target.value);await refresh()};
  showOnly("app");
  await refresh();

  // 登入後檢查是否有比上次查看時間更新的公告，於下方「公告」顯示 NEW。
  await checkNewAnnouncements();

  const eventId=Number(new URLSearchParams(location.search).get("event"));
  if(eventId&&state.events.find(x=>Number(x.id)===eventId)){
    setTimeout(()=>{
      const ev=state.events.find(x=>Number(x.id)===eventId);
      if(!ev || ev.survey_enabled===false)return;
      if(canReplyToEvent(ev))openEvent(eventId);
      else if(state.parent?.is_admin)openAttendanceList(eventId);
    },250);
  }
}

$("previewBindBtn").onclick=async()=>{const code=$("bindCodeInput").value.trim().toUpperCase();if(code.length<4)return toast("請輸入完整綁定碼");try{const d=await api("/api/bind/preview",{method:"POST",body:JSON.stringify({code})});pendingCode=code;const p=d.player;$("bindPreview").classList.remove("hidden");$("bindPreview").innerHTML=`<div class="bindResult"><div class="bindPlayer">⚾ ${p.name}</div><div>${p.team}${p.number?` / #${p.number}`:""}</div><div class="muted">目前已綁定 ${d.linked_parents}/${d.max_parents} 位家長</div>${d.already_bound?'<div class="bindOk">✅ 你已綁定此球員</div>':d.can_bind?'<button id="confirmBindBtn" class="primary">確認綁定</button>':'<div class="bindError">此球員已達家長綁定上限</div>'}</div>`;const b=$("confirmBindBtn");if(b)b.onclick=confirmBinding}catch(e){toast(e.message)}};
async function confirmBinding(){try{const d=await api("/api/bind/confirm",{method:"POST",body:JSON.stringify({code:pendingCode})});toast(`已綁定 ${d.player.name}`);$("bindCodeInput").value="";$("bindPreview").classList.add("hidden");await loadApp()}catch(e){toast(e.message)}}


async function previewExtraBinding(){
  const code=$("extraBindCodeInput").value.trim().toUpperCase();
  if(code.length<4)return toast("請輸入完整綁定碼");

  try{
    const d=await api("/api/bind/preview",{
      method:"POST",
      body:JSON.stringify({code})
    });

    pendingCode=code;
    const p=d.player;

    $("extraBindPreview").classList.remove("hidden");
    $("extraBindPreview").innerHTML=`
      <div class="bindResult">
        <div class="bindPlayer">⚾ ${p.name}</div>
        <div>${p.team}${p.number?` / #${p.number}`:""}</div>
        <div class="muted">目前已綁定 ${d.linked_parents}/${d.max_parents} 位家長</div>
        ${
          d.already_bound
            ? '<div class="bindOk">✅ 你已經綁定此球員</div>'
            : d.can_bind
              ? '<button id="extraConfirmBindBtn" class="primary">確認綁定</button>'
              : '<div class="bindError">此球員已達家長綁定上限</div>'
        }
      </div>`;

    const btn=$("extraConfirmBindBtn");
    if(btn)btn.onclick=confirmExtraBinding;

  }catch(e){
    toast(e.message);
  }
}

async function confirmExtraBinding(){
  try{
    const d=await api("/api/bind/confirm",{
      method:"POST",
      body:JSON.stringify({code:pendingCode})
    });

    toast(`已綁定 ${d.player.name}`);
    $("extraBindCodeInput").value="";
    $("extraBindPreview").classList.add("hidden");

    // Reload account/player list so the newly bound child appears immediately.
    state.playerId=null;
    await loadApp();

    // Return user to profile page after reload.
    document.querySelectorAll(".page").forEach(p=>p.classList.add("hidden"));
    $("profilePage").classList.remove("hidden");
    

    document.querySelectorAll("nav button").forEach(b=>b.classList.remove("active"));
    const profileNav=document.querySelector('nav button[data-page="profilePage"]');
    if(profileNav)profileNav.classList.add("active");

  }catch(e){
    toast(e.message);
  }
}

function volunteerWeekday(d){return ["日","一","二","三","四","五","六"][new Date(d+"T00:00:00").getDay()]};
async function loadVolunteers(){
  const d=await api("/api/volunteers"),players=d.players||[];
  $("volunteerList").innerHTML=(d.slots||[]).map(s=>{
    const full=Number(s.signup_count)>=Number(s.capacity), mine=!!s.signed_by_me;
    return `<div class="card volunteerCard"><div class="top"><div><div>${s.volunteer_date}（${volunteerWeekday(s.volunteer_date)}）</div><h4>${s.group_name}義工</h4></div><span class="status ${mine?"paid":full?"unpaid":""}">${mine?"已登記":full?"已額滿":`${s.signup_count}/${s.capacity}`}</span></div>${s.note?`<div class="meta">📝 ${s.note}</div>`:""}${mine?`<button onclick="cancelVolunteer(${s.id})">取消登記</button>`:full||s.status!=="open"?`<button disabled>目前無法登記</button>`:`<label class="volunteerPlayerLabel">以哪位球員家庭登記<select id="volunteerPlayer_${s.id}">${players.map(p=>`<option value="${p.id}">${p.name}/${p.team}</option>`).join("")}</select></label><button onclick="signupVolunteer(${s.id})">登記義工</button>`}</div>`
  }).join("")||`<div class="card muted">目前沒有開放中的義工時段</div>`;
}
window.signupVolunteer=async id=>{const el=$("volunteerPlayer_"+id);try{await api(`/api/volunteers/${id}/signup`,{method:"POST",body:JSON.stringify({player_id:el&&el.value?Number(el.value):null})});toast("義工登記完成");await loadVolunteers()}catch(e){toast(e.message)}};
window.cancelVolunteer=async id=>{if(!confirm("確定取消這個義工登記嗎？"))return;try{await api(`/api/volunteers/${id}/signup`,{method:"DELETE"});toast("已取消義工登記");await loadVolunteers()}catch(e){toast(e.message)}};


function contentSeenKey(kind, suffix=""){
  return `${kind}:${suffix||""}`;
}

function maxNumericId(rows){
  return (Array.isArray(rows)?rows:[]).reduce((m,x)=>Math.max(m,Number(x?.id)||0),0);
}

function setNavBadge(id,hasNew){
  const badge=$(id);
  if(badge) badge.classList.toggle("hidden",!hasNew);
}

async function loadContentSeen(){
  try{
    state.contentSeen=await api("/api/content-seen")||{};
  }catch(e){
    console.warn("loadContentSeen failed:",e);
    state.contentSeen={};
  }
}

async function saveContentSeen(kind,lastSeenId,suffix=""){
  const scope=String(suffix||"");
  const id=Math.max(0,Number(lastSeenId)||0);
  await api("/api/content-seen",{
    method:"POST",
    body:JSON.stringify({kind,scope,last_seen_id:id})
  });
  state.contentSeen[contentSeenKey(kind,scope)]=id;
}

async function updateIdBadge(kind, rows, badgeId, suffix=""){
  const newest=maxNumericId(rows);
  const key=contentSeenKey(kind,String(suffix||""));
  const raw=state.contentSeen[key];
  if(!newest){
    setNavBadge(badgeId,false);
    return false;
  }
  // 尚未有已讀紀錄時，代表目前內容尚未被這位家長讀取，應顯示 NEW。
  // 只有實際進入該頁面後，才會由 mark*Seen() 寫入已讀狀態並清除 NEW。
  if(raw===undefined || raw===null){
    setNavBadge(badgeId,true);
    return true;
  }
  const hasNew=newest>Number(raw||0);
  setNavBadge(badgeId,hasNew);
  return hasNew;
}

async function markIdRowsSeen(kind, rows, badgeId, suffix=""){
  const newest=maxNumericId(rows);
  try{
    await saveContentSeen(kind,newest,suffix);
  }catch(e){
    console.warn("mark content seen failed:",e);
  }
  setNavBadge(badgeId,false);
}

function announcementIdentity(a){
  return a ? String(Number(a.id)||a.id||"") : "";
}

function newestAnnouncement(rows){
  return Array.isArray(rows)&&rows.length ? rows.reduce((best,a)=>(Number(a?.id)||0)>(Number(best?.id)||0)?a:best,rows[0]) : null;
}

function getAnnouncementLastSeen(){
  return String(state.contentSeen[contentSeenKey("announcement","")]||"");
}

function setAnnouncementBadge(hasNew){
  setNavBadge("announcementNewBadge",hasNew);
  const homeNotice=$("newAnnouncementHomeNotice");
  if(homeNotice) homeNotice.classList.toggle("hidden",!hasNew);
}

async function checkNewAnnouncements(){
  try{
    const data=await api("/api/announcements");
    const rows=Array.isArray(data)?data:(Array.isArray(data?.announcements)?data.announcements:[]);
    announcementRowsCache=rows;
    const newest=maxNumericId(rows);
    const key=contentSeenKey("announcement","");
    const raw=state.contentSeen[key];
    if(!newest){
      setAnnouncementBadge(false);
      return;
    }
    if(raw===undefined || raw===null){
      setAnnouncementBadge(true);
      return;
    }
    setAnnouncementBadge(newest>Number(raw||0));
  }catch(e){
    console.warn("checkNewAnnouncements failed:",e);
  }
}

async function markAnnouncementsSeen(rows){
  const newest=maxNumericId(rows);
  try{await saveContentSeen("announcement",newest,"");}catch(e){console.warn("mark announcement seen failed:",e);}
  setAnnouncementBadge(false);
}

async function checkNewEvents(){
  await updateIdBadge("event",state.events,"homeNewBadge");
}
async function markEventsSeen(){
  await markIdRowsSeen("event",state.events,"homeNewBadge");
}
async function checkNewPayments(){
  await updateIdBadge("payment",state.payments,"paymentNewBadge",String(state.playerId||""));
}
async function markPaymentsSeen(){
  await markIdRowsSeen("payment",state.payments,"paymentNewBadge",String(state.playerId||""));
}

function normalizeAnnouncementTargets(value){
  if(Array.isArray(value)) return value.map(String);

  if(value===null || value===undefined || value==="") return [];

  // PostgreSQL JSONB normally arrives as an array, but legacy data may
  // occasionally arrive as a JSON string or plain text.
  if(typeof value==="string"){
    const s=value.trim();

    if(!s) return [];

    try{
      const parsed=JSON.parse(s);
      if(Array.isArray(parsed)) return parsed.map(String);
    }catch{}

    return s
      .replace(/[\[\]"']/g,"")
      .split(/[、,，/ ]+/)
      .map(x=>x.trim())
      .filter(Boolean);
  }

  return [];
}

function announcementTargetLabel(a){
  const type=a?.target_type || "all";
  const targets=normalizeAnnouncementTargets(a?.target_values);

  if(type==="all") return "全部";
  if(type==="team") return targets.length ? targets.join("、") : "組別";
  if(type==="parent") return "指定家長";
  return "球隊通知";
}

function escapeParentHtml(text){
  return String(text??"")
    .replaceAll("&","&amp;")
    .replaceAll("<","&lt;")
    .replaceAll(">","&gt;")
    .replaceAll('"',"&quot;")
    .replaceAll("'","&#039;");
}

// Convert URLs in announcement text into safe clickable links while preserving line breaks.
function renderAnnouncementText(message){
  const text=String(message??"");
  const urlPattern=/https?:\/\/[^\s<>"']+/gi;
  let result="",lastIndex=0;
  for(const match of text.matchAll(urlPattern)){
    const start=match.index;
    const raw=match[0];
    const urlText=raw.replace(/[.,!?;:，。！？；：、）)\]】]+$/u,"");
    result+=escapeParentHtml(text.slice(lastIndex,start)).replace(/\r?\n/g,"<br>");
    if(urlText){
      try{
        const url=new URL(urlText);
        if(url.protocol==="https:"||url.protocol==="http:"){
          result+=`<a href="${escapeParentHtml(url.href)}" target="_blank" rel="noopener noreferrer" style="color:#1456a0;text-decoration:underline;overflow-wrap:anywhere">${escapeParentHtml(urlText)}</a>`;
        }else result+=escapeParentHtml(urlText);
      }catch{result+=escapeParentHtml(urlText);}
    }
    result+=escapeParentHtml(raw.slice(urlText.length));
    lastIndex=start+raw.length;
  }
  return result+escapeParentHtml(text.slice(lastIndex)).replace(/\r?\n/g,"<br>");
}

async function loadAnnouncements(){
  const box=$("announcementList");
  if(!box) return;

  announcementLastSeenBeforeOpen=getAnnouncementLastSeen();
  box.innerHTML=`<div class="card muted">公告載入中...</div>`;

  try{
    const data=await api("/api/announcements");

    // Defensive handling in case an older backend returns an object wrapper.
    const rows=Array.isArray(data)
      ? data
      : Array.isArray(data?.announcements)
        ? data.announcements
        : [];

    console.log("announcements loaded:", rows);
    announcementRowsCache=rows;

    if(!rows.length){
      box.innerHTML=`<div class="card muted">目前沒有公告</div>`;
      setAnnouncementBadge(false);
      return;
    }

    const cards=[];

    for(const raw of rows){
      if(!raw || typeof raw!=="object") continue;

      const a={
        ...raw,
        target_values:normalizeAnnouncementTargets(raw.target_values)
      };

      let dateText="";
      if(a.created_at){
        const dt=new Date(a.created_at);
        dateText=Number.isNaN(dt.getTime())
          ? String(a.created_at)
          : dt.toLocaleString("zh-TW");
      }

      const title=String(a.title||"").trim() || "球隊通知";
      const message=String(a.message_text||"");
      const isNew=(Number(a.id)||0)>Number(announcementLastSeenBeforeOpen||0);

      cards.push(`
        <div class="card announcementCard">
          <div class="announcementTop">
            <div>
              <div class="announcementDate">${escapeParentHtml(dateText)}</div>
              <h3>${escapeParentHtml(title)}${isNew?`<span class="announcementNewTag">NEW</span>`:""}</h3>
            </div>
            <span class="tag">${escapeParentHtml(announcementTargetLabel(a))}</span>
          </div>

          <div class="announcementText">
            ${renderAnnouncementText(message)}
          </div>
        </div>
      `);
    }

    box.innerHTML=cards.join("") || `<div class="card muted">目前沒有公告</div>`;
    await markAnnouncementsSeen(rows);

  }catch(e){
    console.error("loadAnnouncements failed:",e);
    box.innerHTML=`
      <div class="card">
        <strong>公告載入失敗</strong>
        <div class="muted" style="margin-top:6px">
          ${escapeParentHtml(e?.message||"未知錯誤")}
        </div>
      </div>`;
  }
}

const refreshHomeBtn=$("refreshHomeBtn");
if(refreshHomeBtn){
  refreshHomeBtn.onclick=async()=>{
    refreshHomeBtn.disabled=true;
    try{
      await refresh();
      await markEventsSeen();
      toast("首頁已重新整理");
    }catch(e){
      toast(e.message||"重新整理失敗");
    }finally{
      refreshHomeBtn.disabled=false;
    }
  };
}

const refreshPaymentsBtn=$("refreshPaymentsBtn");
if(refreshPaymentsBtn){
  refreshPaymentsBtn.onclick=async()=>{
    refreshPaymentsBtn.disabled=true;
    try{
      await refresh();
      await markPaymentsSeen();
      toast("繳費資料已重新整理");
    }catch(e){
      toast(e.message||"重新整理失敗");
    }finally{
      refreshPaymentsBtn.disabled=false;
    }
  };
}

const refreshAnnouncementsBtn=$("refreshAnnouncementsBtn");
if(refreshAnnouncementsBtn){
  refreshAnnouncementsBtn.onclick=async()=>{
    refreshAnnouncementsBtn.disabled=true;
    try{
      await loadAnnouncements();
      toast("公告已重新整理");
    }finally{
      refreshAnnouncementsBtn.disabled=false;
    }
  };
}

function eventListUrl(){
  const q=new URLSearchParams();
  if(state.playerId!=null)q.set("player_id",String(state.playerId));
  if(state.parent?.is_admin)q.set("all_events","true");
  return "/api/events?"+q.toString();
}
function canReplyToEvent(ev){
  if(state.playerId==null || ev.survey_enabled===false)return false;
  return state.parent?.is_admin ? ev.selected_player_invited===true : ev.selected_player_invited!==false;
}
async function refresh(){state.events=await api(eventListUrl());const p=state.players.find(x=>x.id===state.playerId);if(p){$("playerName").textContent=(p.number!==null && p.number!==undefined && String(p.number).trim()!=="" ? `#${p.number} ` : "")+p.name;$("playerTeam").textContent=p.team;const a=await api(`/api/players/${state.playerId}/attendance`);state.attendance=Object.fromEntries(a.map(x=>[x.event_id,x]));state.payments=await api(`/api/players/${state.playerId}/payments`);}else{
  $("playerName").textContent="管理員";
  $("playerTeam").textContent="尚未綁定球員";
  state.attendance={};state.payments=[];
}
const heading=$("homeEventsHeading");
if(heading)heading.textContent=state.parent?.is_admin?"全隊近期活動":"近期活動";
renderEvents();renderPayments(state.payments);await checkNewEvents();await checkNewPayments()}
function renderEvents(){
  $("events").innerHTML=state.events.map(ev=>{
    const a=state.attendance[ev.id];
    let ans="尚未回覆";
    if(a){
      if(a.attendance_status==="leave") ans="請假";
      else if(a.attendance_status==="attend" && ev.event_type==="practice" && a.practice_duration==="morning_leave") ans="下午出席";
      else if(a.attendance_status==="attend" && ev.event_type==="practice" && a.practice_duration==="afternoon_leave") ans="上午出席";
      else if(a.attendance_status==="attend" && ev.event_type==="practice" && a.practice_duration==="half") ans="半天（舊資料）";
      else if(a.attendance_status==="attend") ans="✅ 已登記出席";
      else ans="未確定";
    }
    const meet=ev.meet_time_tbd?"未定":(ev.meet_time||"未定");
    const matches=(ev.matches||[]).map((m,i)=>`<div class="matchLine"><strong>第${i+1}場</strong>　${m.game_time_tbd?"未定":(m.game_time||"未定")}　🆚 ${m.opponent||"未定"}</div>`).join("");
    const noticeOnly=ev.survey_enabled===false;
    const canReply=canReplyToEvent(ev);
    const statusHtml=noticeOnly?"":canReply?`<span class="status ${a?'paid':'unpaid'}">${ans}</span>`:'<span class="muted">目前球員未受邀</span>';
    const actions=noticeOnly?"":`<div class="eventActionRow">${canReply?`<button onclick="openEvent(${ev.id})">${a?"修改登記":"立即回覆"}</button>`:""}<button class="secondaryBtn" onclick="openAttendanceList(${ev.id})">查看出席名單</button></div>`;
    return `<div class="card eventCard"><div class="top"><div><div>${ev.event_date}</div><h4>${ev.title}</h4></div>${statusHtml}</div><div class="meta">📍 ${ev.location}</div><div class="meta">🕗 集合：${meet}</div>${matches?`<div class="matchList">${matches}</div>`:""}${actions}</div>`
  }).join("")||`<div class="card muted">目前沒有活動</div>`
}
function paymentStatusText(p){
  return p.status==="paid"?"已繳":p.status==="pending"?"待確認":"未繳";
}
function paymentCard(p){
  const methodText=p.payment_method==="cash"?"現場繳交":p.payment_method==="transfer"?"轉帳匯款":"";
  const transferInfo=p.transfer_date||p.transfer_account_last5||methodText
    ? `<div class="meta">${methodText?`方式：${escapeHtml(methodText)}　`:""}日期：${escapeHtml(p.transfer_date||"-")}${p.payment_method==="transfer"?`　後五碼：${escapeHtml(p.transfer_account_last5||"-")}`:""}</div>`
    : "";
  const action=p.status==="paid"
    ? ""
    : `<button type="button" class="secondaryBtn" onclick="openPaymentTransfer(${p.id})">${p.status==="pending"?"修改繳費資料":"回報繳費"}</button>`;
  const note=p.note?.trim()
    ? `<div class="paymentNote"><strong>備註：</strong>${escapeHtml(p.note)}</div>`
    : "";
  return `<div class="card payment"><div><strong>${escapeHtml(p.title)}</strong><div class="meta">${p.due_date?"繳費截止日：":""}${escapeHtml(p.due_date||"")}</div>${note}${transferInfo}${action?`<div style="margin-top:10px">${action}</div>`:""}</div><div><strong>${money(p.amount)}</strong><div><span class="status ${p.status}">${paymentStatusText(p)}</span></div></div></div>`;
}
function renderPayments(rows){
  $("payments").innerHTML=rows.map(paymentCard).join("")||`<div class="card">目前沒有繳費項目</div>`;
  const u=rows.filter(x=>x.status!=="paid");
  $("paymentsPreview").innerHTML=u.slice(0,3).map(paymentCard).join("")||`<div class="card">目前沒有待繳費用</div>`;
}

function updatePaymentMethodFields(){
  const method=document.querySelector('input[name="paymentMethod"]:checked')?.value||"";
  $("paymentCashFields").classList.toggle("hidden",method!=="cash");
  $("paymentTransferFields").classList.toggle("hidden",method!=="transfer");
  $("paymentCashDate").required=method==="cash";
  $("paymentTransferDate").required=method==="transfer";
  $("paymentTransferLast5").required=method==="transfer";
}

document.querySelectorAll('input[name="paymentMethod"]').forEach(x=>{
  x.addEventListener("change",updatePaymentMethodFields);
});

window.openPaymentTransfer=id=>{
  const p=state.payments.find(x=>Number(x.id)===Number(id));
  if(!p)return;
  $("paymentTransferId").value=p.id;
  $("paymentTransferTitle").textContent=`${p.title}｜${money(p.amount)}`;

  document.querySelectorAll('input[name="paymentMethod"]').forEach(x=>x.checked=false);
  if(p.payment_method){
    const radio=document.querySelector(`input[name="paymentMethod"][value="${p.payment_method}"]`);
    if(radio)radio.checked=true;
  }

  // 新回報時日期預設空白；若是待確認資料重新編輯，保留原本已填日期。
  $("paymentCashDate").value=p.payment_method==="cash"?(p.transfer_date||""):"";
  $("paymentTransferDate").value=p.payment_method==="transfer"?(p.transfer_date||""):"";
  $("paymentTransferLast5").value=p.payment_method==="transfer"?(p.transfer_account_last5||""):"";
  updatePaymentMethodFields();
  paymentTransferDialog.showModal();
};

$("closePaymentTransferDialog").onclick=()=>paymentTransferDialog.close();
$("cancelPaymentTransfer").onclick=()=>paymentTransferDialog.close();
$("paymentTransferLast5").addEventListener("input",e=>{
  e.target.value=e.target.value.replace(/\D/g,"").slice(0,5);
});

$("paymentTransferForm").onsubmit=async e=>{
  e.preventDefault();
  const id=Number($("paymentTransferId").value);
  const payment_method=document.querySelector('input[name="paymentMethod"]:checked')?.value||"";

  if(!payment_method){
    toast("請選擇現場繳交或轉帳匯款");
    return;
  }

  let transfer_date="";
  let account_last5="";

  if(payment_method==="cash"){
    transfer_date=$("paymentCashDate").value;
    if(!transfer_date){toast("請選擇繳交日期");return;}
  }else{
    transfer_date=$("paymentTransferDate").value;
    account_last5=$("paymentTransferLast5").value.trim();
    if(!transfer_date){toast("請選擇轉帳日期");return;}
    if(!/^\d{5}$/.test(account_last5)){toast("帳號後五碼請輸入 5 位數字");return;}
  }

  try{
    await api(`/api/payments/${id}/transfer`,{
      method:"PUT",
      body:JSON.stringify({payment_method,transfer_date,account_last5,expected_version:state.payments.find(p=>Number(p.id)===id)?.version})
    });
    paymentTransferDialog.close();
    toast("繳費資料已送出，等待管理員確認");
    await refresh();
  }catch(err){
    toast(err.message);
  }
};

function escapeHtml(value){
  return String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[ch]));
}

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

function attendancePlayerLabel(p){
  const no=String(p.number??"").trim();
  return `${no?`#${escapeHtml(no)} `:""}${escapeHtml(p.name)}${p.team?` <span class="attendanceTeam">${escapeHtml(p.team)}</span>`:""}`;
}
function attendanceStatusText(p){
  if(p.attendance_status==="attend"){
    if(p.practice_duration==="morning_leave") return "下午出席";
    if(p.practice_duration==="afternoon_leave") return "上午出席";
    if(p.practice_duration==="half") return "半天出席";
    return "出席";
  }
  if(p.attendance_status==="leave") return "請假";
  if(p.attendance_status==="maybe") return "未確定";
  return "尚未回覆";
}
function lockAttendanceDialogPage(){
  document.body.classList.add("attendance-dialog-open");
}

function unlockAttendanceDialogPage(){
  document.body.classList.remove("attendance-dialog-open");
}
window.openAttendanceList=async id=>{
  const ev=state.events.find(x=>Number(x.id)===Number(id));
  if(!ev)return;
  $("attendanceListTitle").textContent=ev.title;
  $("attendanceListContent").innerHTML='<div class="muted">載入中...</div>';
  lockAttendanceDialogPage();
  attendanceListDialog.showModal();
  $("attendanceListContent").scrollTop=0;
  try{
    const rows=await api(`/api/events/${id}/attendance-summary`);
    const groups=[
      {key:"attend",title:"✅ 出席",rows:rows.filter(x=>x.attendance_status==="attend")},
      {key:"leave",title:"請假",rows:rows.filter(x=>x.attendance_status==="leave")},
      {key:"maybe",title:"未確定",rows:rows.filter(x=>x.attendance_status==="maybe")},
      {key:"pending",title:"尚未回覆",rows:rows.filter(x=>!x.attendance_status)}
    ];
    
    const replyTimeKey=p=>{
      const t=Date.parse(p.updated_at||"");
      return Number.isFinite(t)?t:Infinity;
    };

    groups.forEach(g=>{
      if(ev.event_type==="game" && g.key!=="pending"){
        g.rows.sort((a,b)=>{
          const ta=replyTimeKey(a);
          const tb=replyTimeKey(b);
          return ta===tb?0:ta<tb?-1:1;
        });
      }
    });

    const showMeals=!!ev.meal_enabled;
    // 只統計本活動的出席球員，依少棒／青少棒分開顯示，不顯示跨組總數。
    const mealGroups=[
      {label:"少棒（U12＋U10）",test:t=>/U\s*[-_]?\s*(12|10)(?!\d)|少棒(?!青)/i.test(t)},
      {label:"青少棒（U15＋U13）",test:t=>/U\s*[-_]?\s*(15|13)(?!\d)|青少棒/i.test(t)},
      {label:"其他組別",test:()=>true}
    ];
    const mealBuckets=mealGroups.map(g=>({...g,players:[]}));
    rows.forEach(p=>{
      const team=String(p.team||"");
      const bucket=mealBuckets.find(g=>g.test(team));
      bucket.players.push(p);
    });
    const mealHeader=showMeals?mealBuckets.filter(g=>g.players.length).map(g=>{
      const attending=g.players.filter(p=>p.attendance_status==="attend");
      const playerMeals=attending.reduce((n,p)=>n+Number(p.player_meals||0),0);
      const parentMeals=attending.reduce((n,p)=>n+Number(p.parent_meals||0),0);
      return `<div class="card">🍱 ${g.label} 訂餐：<strong>${playerMeals+parentMeals}</strong> 份（球員 ${playerMeals}／家長 ${parentMeals}）</div>`;
    }).join(""):"";
    $("attendanceListContent").innerHTML=mealHeader+groups.map(g=>`<section class="attendanceGroup ${g.key}"><div class="attendanceGroupTitle"><strong>${g.title}</strong><span>${g.rows.length} 人</span></div>${g.rows.length?`<div class="attendancePlayerList">${g.rows.map(p=>`<div class="attendancePlayer"><div class="attendancePlayerMain"><span>${attendancePlayerLabel(p)}</span>${p.attendance_status?`<div class="attendancePublicNote">登記時間：${escapeHtml(attendanceReplyTime(p))}</div>`:""}${p.attendance_status==="attend"&&String(p.attendance_note||"").trim()?`<div class="attendancePublicNote">📝 備註：${escapeHtml(p.attendance_note)}</div>`:p.attendance_status==="leave"&&String(p.leave_reason||"").trim()?`<div class="attendancePublicNote">📝 請假原因：${escapeHtml(p.leave_reason)}</div>`:""}</div><small>${escapeHtml(attendanceStatusText(p))}</small>${showMeals&&p.attendance_status==="attend"?`<div class="attendancePublicNote">🍱 ${Number(p.player_meals||0)+Number(p.parent_meals||0)===0?"不訂餐":`球員 ${Number(p.player_meals||0)} 份／家長 ${Number(p.parent_meals||0)} 份`}</div>`:""}</div>`).join("")}</div>`:'<div class="muted attendanceEmpty">目前沒有</div>'}</section>`).join("");
  }catch(e){
    $("attendanceListContent").innerHTML=`<div class="card muted">${escapeHtml(e.message)}</div>`;
  }
};
$("closeAttendanceListDialog").onclick=()=>{
  attendanceListDialog.close();
};

attendanceListDialog.addEventListener("close",()=>{
  unlockAttendanceDialogPage();
});

let editingEventPlayerId=0,editingEventVersion=0;
window.openEvent=id=>{
  const ev=state.events.find(x=>Number(x.id)===Number(id));
  if(!ev)return;
  if(!canReplyToEvent(ev)){
    if(state.parent?.is_admin && ev.survey_enabled!==false)openAttendanceList(id);
    return;
  }

  currentEventType=ev.event_type||"practice";
  const a=state.attendance[id];
  editingEventPlayerId=state.playerId;editingEventVersion=a?.version||0;

  $("eventId").value=id;
  $("dialogEventTitle").textContent=ev.title;

  const s=a?.attendance_status||"attend";
  const r=document.querySelector(`input[name=status][value=${s}]`);
  (r||document.querySelector('input[name=status][value="attend"]')).checked=true;

  if(currentEventType==="practice"){
    let duration=a?.practice_duration||"full";
    // 舊的 half 無法判斷上午或下午，編輯時預設為全天，避免誤判。
    if(!["full","morning_leave","afternoon_leave"].includes(duration)) duration="full";
    const d=document.querySelector(`input[name=practice_duration][value=${duration}]`);
    (d||document.querySelector('input[name=practice_duration][value="full"]')).checked=true;
  }

  $("leaveReason").value=a?.leave_reason||"";
  $("attendanceNote").value=a?.attendance_note||"";
  $("eventMealBox").classList.toggle("hidden",!ev.meal_enabled);
  $("eventPlayerMeals").value=a ? Number(a.player_meals||0) : 1;
  $("eventParentMeals").value=Number(a?.parent_meals||0);
  $("eventNoMeals").checked=!!a && Number(a.player_meals||0)+Number(a.parent_meals||0)===0;
  toggleMealQuantity();


  toggleAttendanceOptions();
  eventDialog.showModal();
};
function toggleMealQuantity(){
  const noMeals=$("eventNoMeals").checked;
  $("eventMealQuantityBox").classList.toggle("hidden",noMeals);
  $("eventPlayerMeals").disabled=noMeals;
  $("eventParentMeals").disabled=noMeals;
}
$("eventNoMeals").addEventListener("change",toggleMealQuantity);
function toggleAttendanceOptions(){
  const status=document.querySelector("input[name=status]:checked").value;
  const isAttend=status==="attend";
  const isLeave=status==="leave";
  const isPractice=currentEventType==="practice";
  const duration=document.querySelector("input[name=practice_duration]:checked")?.value||"full";
  const isPartialLeave=isPractice && isAttend && (duration==="morning_leave"||duration==="afternoon_leave");

  $("practiceDurationBox").classList.toggle("hidden",!(isPractice&&isAttend));

  // 出席時顯示備註。
  $("attendanceNoteBox").classList.toggle("hidden",!isAttend);

  // 整天請假，或練球只有半天出席時，都可填請假原因。
  $("leaveBox").classList.toggle("hidden",!(isLeave||isPartialLeave));

  // 請假時不顯示訂餐；若改回出席，恢復原本的訂餐輸入值。
  const ev=state.events.find(x=>Number(x.id)===Number($("eventId").value));
  $("eventMealBox").classList.toggle("hidden",!isAttend||!ev?.meal_enabled);
}
document.querySelectorAll("input[name=status], input[name=practice_duration]").forEach(x=>x.onchange=toggleAttendanceOptions);$("closeDialog").onclick=()=>eventDialog.close();
$("eventForm").onsubmit=async e=>{e.preventDefault();try{
  const id=Number($("eventId").value);
  const selectedStatus=document.querySelector("input[name=status]:checked").value;
  const selectedDuration=(currentEventType==="practice"&&selectedStatus==="attend")
    ?(document.querySelector("input[name=practice_duration]:checked")?.value||"full")
    :"full";
  if(selectedStatus==="attend" && state.events.find(x=>Number(x.id)===id)?.meal_enabled && !$("eventNoMeals").checked && ["eventPlayerMeals","eventParentMeals"].some(k=>!Number.isInteger(Number($(k).value))||Number($(k).value)<0||Number($(k).value)>100||$(k).value.trim()===""))throw new Error("訂餐數量請輸入 0～100 的整數");
  await api(`/api/events/${id}/attendance`,{method:"PUT",body:JSON.stringify({
    player_id:editingEventPlayerId,
    expected_version:editingEventVersion,
    attendance_status:selectedStatus,
    leave_reason:selectedStatus==="leave"?$("leaveReason").value:"",
    practice_duration:selectedDuration,
    attendance_note:selectedStatus==="attend"?$("attendanceNote").value:"",
    ...(state.events.find(x=>Number(x.id)===id)?.meal_enabled?{
      player_meals:selectedStatus==="leave"||$("eventNoMeals").checked?0:Number($("eventPlayerMeals").value),parent_meals:selectedStatus==="leave"||$("eventNoMeals").checked?0:Number($("eventParentMeals").value)
    }:{})
  })});eventDialog.close();toast("登記完成");await refresh()}catch(e){toast(e.message)}};

let integratedAdminToken="";

function updateManagementVisibility(){
  const nav=$("managementNav");
  if(!nav)return;
  nav.classList.toggle("hidden",!state.parent?.is_admin);
}

async function openIntegratedAdmin(){
  const loading=$("managementLoading"),denied=$("managementDenied"),frame=$("adminFrame");
  loading?.classList.remove("hidden");denied?.classList.add("hidden");frame?.classList.add("hidden");
  try{
    const handoff=await api("/api/auth/web-handoff",{method:"POST"});
    const url=new URL(handoff.url);
    if(url.origin!==location.origin)throw new Error("管理入口網域設定不一致");
    frame.onload=()=>{loading?.classList.add("hidden");frame?.classList.remove("hidden")};
    frame.src=url.href;
  }catch(e){loading?.classList.add("hidden");denied?.classList.remove("hidden");toast(e.message)}
}
$("reloadAdminFrame")?.addEventListener("click",()=>openIntegratedAdmin(true));

const newAnnouncementHomeNotice=$("newAnnouncementHomeNotice");
if(newAnnouncementHomeNotice){
  newAnnouncementHomeNotice.onclick=async()=>{
    document.querySelectorAll(".page").forEach(p=>p.classList.add("hidden"));
    $("announcementsPage").classList.remove("hidden");
    document.querySelectorAll("nav button").forEach(b=>b.classList.remove("active"));
    const nav=document.querySelector('nav button[data-page="announcementsPage"]');
    if(nav)nav.classList.add("active");
    await loadAnnouncements();
  };
}

document.querySelectorAll("nav button").forEach(btn=>btn.onclick=async()=>{
  document.querySelectorAll(".page").forEach(p=>p.classList.add("hidden"));
  $(btn.dataset.page).classList.remove("hidden");
  document.querySelectorAll("nav button").forEach(b=>b.classList.remove("active"));
  btn.classList.add("active");

  if(btn.dataset.page==="homePage") await markEventsSeen();
  if(btn.dataset.page==="paymentsPage") await markPaymentsSeen();

  if(btn.dataset.page==="announcementsPage"){
    try{
      await loadAnnouncements();
    }catch(e){
      console.error("announcement page load failed:",e);
      const box=$("announcementList");
      if(box){
        box.innerHTML=`<div class="card"><strong>公告載入失敗</strong><div class="muted">${String(e?.message||e)}</div></div>`;
      }
    }
  }

  if(btn.dataset.page==="volunteerPage"){
    await loadVolunteerDutyParent();
  }

  if(btn.dataset.page==="managementPage"){
    await openIntegratedAdmin();
  }
});

const extraPreviewBtn=$("extraPreviewBindBtn");
if(extraPreviewBtn)extraPreviewBtn.onclick=previewExtraBinding;


const requestFriendBtn=$("requestFriendBtn");
if(requestFriendBtn){
  requestFriendBtn.onclick=async()=>{
    try{
      $("friendshipError").classList.add("hidden");
      if(typeof liff==="undefined" || !config.liff_id) throw new Error("LIFF 尚未初始化");
      if(typeof liff.isApiAvailable==="function" && !liff.isApiAvailable("requestFriendship")) throw new Error("目前環境不支援加入好友功能");
      await liff.requestFriendship();
      const friendship=await liff.getFriendship();
      if(friendship && friendship.friendFlag){
        toast("已加入青山社區棒球隊小幫手");
        await loadApp();
      }else{
        $("friendshipError").textContent="目前仍未偵測到好友狀態，請完成加入後再按『重新檢查』。";
        $("friendshipError").classList.remove("hidden");
      }
    }catch(e){
      console.error("requestFriendship failed:",e);
      $("friendshipError").textContent="加入好友沒有完成："+(e.message||"請稍後再試");
      $("friendshipError").classList.remove("hidden");
    }
  };
}

const recheckFriendBtn=$("recheckFriendBtn");
if(recheckFriendBtn){
  recheckFriendBtn.onclick=async()=>{
    try{
      const ok=await ensureLineFriendship();
      if(ok){toast("好友狀態確認完成");await loadApp()}
    }catch(e){toast(e.message)}
  };
}


function openGoogleVolunteerApp(){
  const url=config.volunteer_url;
  if(!url){
    return toast("尚未設定義工排班網址");
  }

  try{
    if(typeof liff!=="undefined" &&
       typeof liff.isInClient==="function" &&
       liff.isInClient() &&
       typeof liff.openWindow==="function"){
      liff.openWindow({
        url:url,
        external:false
      });
      return;
    }
  }catch(e){
    console.warn("LIFF openWindow failed:",e);
  }

  window.location.href=url;
}

const openVolunteerBtn=$("openVolunteerWebApp");
if(openVolunteerBtn){
  openVolunteerBtn.onclick=openGoogleVolunteerApp;
}


let deferredInstallPrompt=null;

function isIosDevice(){
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function isStandaloneMode(){
  return window.matchMedia("(display-mode: standalone)").matches ||
         window.navigator.standalone === true;
}

function updateInstallUI(){
  const btn=$("installPwaBtn");
  const ios=$("iosInstallHelp");
  const done=$("installedNotice");
  if(!btn || !ios || !done)return;

  btn.classList.add("hidden");
  ios.classList.add("hidden");
  done.classList.add("hidden");

  if(isStandaloneMode()){
    done.classList.remove("hidden");
    return;
  }

  if(deferredInstallPrompt){
    btn.classList.remove("hidden");
    return;
  }

  if(isIosDevice()){
    ios.classList.remove("hidden");
  }
}

window.addEventListener("beforeinstallprompt",e=>{
  e.preventDefault();
  deferredInstallPrompt=e;
  updateInstallUI();
});

window.addEventListener("appinstalled",()=>{
  deferredInstallPrompt=null;
  toast("青山棒球 APP 已安裝");
  updateInstallUI();
});

const installPwaBtn=$("installPwaBtn");
if(installPwaBtn){
  installPwaBtn.onclick=async()=>{
    if(!deferredInstallPrompt){
      updateInstallUI();
      return;
    }

    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt=null;
    updateInstallUI();
  };
}

if("serviceWorker" in navigator){
  window.addEventListener("load",()=>{
    navigator.serviceWorker.register("/service-worker.js")
      .catch(err=>console.warn("Service worker registration failed:",err));
  });
}

window.addEventListener("load",updateInstallUI);

start();

console.log("qingshan release 20260905-2 loaded");

const deleteAccountButton=document.getElementById("deleteAccountBtn");
if(deleteAccountButton)deleteAccountButton.onclick=async()=>{
  if(prompt("此操作刪除家長個資、綁定及個人訊息。共用球員出席與繳費保留。請先重新登入，再輸入「刪除帳號」")!=="刪除帳號")return;
  try{await api("/api/me/deletion-request",{method:"POST",body:JSON.stringify({confirmation:"刪除帳號"})});
    localStorage.removeItem("teamToken");localStorage.removeItem("teamRefresh");location.reload();
  }catch(e){toast(e.message)}
};
