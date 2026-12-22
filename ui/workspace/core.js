const $=s=>document.querySelector(s),main=$('main'),dlg=$('dialog'),esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;")
const icons={home:'M3 10 12 3l9 7v11h-6v-7H9v7H3Z',cal:'M4 5h16v16H4zM4 10h16M8 3v4m8-4v4M8 14h2m4 0h2m-8 3h2',edit:'M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4',chart:'M3 3v18h18M8 16v-5m5 5V5m5 11V8',clock:'M3 12a9 9 0 1 0 9-9 9 9 0 0 0-8 5M3 3v6h6m3-2v6l4 2',search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6',star:'m12 2 3 6.5 7 1-5 5 1 7-6-3.5-6 3.5 1-7-5-5 7-1Z',up:'M12 16V3M6 9l6-6 6 6M3 15v6h18v-6',plus:'M4 12h16M12 4v16',wave:'M2 12h5l3-9 4 18 3-9h5',cube:'m12 2 9 5v10l-9 5-9-5V7Zm0 20V12L3 7m9 5 9-5',temp:'M9 14V5a3 3 0 1 1 6 0v9a5 5 0 1 1-6 0M12 9v9',arrow:'M3 12h17m-7-7 7 7-7 7',menu:'M3 6h18M3 12h18M3 18h18',x:'M5 5l14 14M5 19 19 5',right:'m9 5 7 7-7 7',left:'m15 5-7 7 7 7',layers:'m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5'}
function ic(n){return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[n]+'"/></svg>'}
Object.assign(icons,{list:'M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13',grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',settings:'M3 6h7m4 0h7M3 17h12m4 0h2M10 3h4v6h-4zM15 14h4v6h-4z',compare:'M4 8h16l-5-5M20 16H4l5 5',panel:'M3 4h18v16H3zM9 4v16',file:'M6 2h8l5 5v15H6zM14 2v6h5M9 12h7m-7 4h7'})
const B=(s,a,c='',title='')=>`<button class="${c}" onclick="${esc(a)}" title="${esc(title)}">${s}</button>`,I=(n,a,l,c='small')=>B(ic(n),a,c,l),tag=(s,c='',dot=false)=>`<span class="tag ${c}">${dot?'<i></i>':''}${esc(s)}</span>`,opts=(a,v)=>a.map((n,i)=>`<option value="${i}" ${v==i?'selected':''}>${esc(n)}</option>`).join(''),seg=(a,v,act,c='seg')=>`<div class="${c}">${a.map((n,i)=>B(n,act.replace('@',i),i==v?'on':'')).join('')}</div>`,empty=s=>`<p class="box muted">${s}</p>`
const names=['홈','Daily','KPI 관리','전체 업무','분석 탐색','즐겨찾기','임시 저장','자료 가져오기','설정'],states=['진행 중','대기','완료','미착수'],types=['분석','검증','데이터 확보','회의','공유','조치','기타'],symbols=['wave','cube','temp','chart','layers','settings','file','clock'],modes=['단일 분석','호기 비교','Recipe 비교','기타 비교'],fields=['호기','Recipe','PM','Step','Sensor'],kpis=['일반 업무','#41 전압 이상 원인 확인','#52 Chamber 상태 모니터링','#58 공정 편차 분석','#63 설비 데이터 관리'],plan=['기존 계획 유지','새 계획으로 변경','기존 계획 완료']
const connectedWorkspace = location.protocol === 'http:' && location.hostname === '127.0.0.1' && location.pathname.endsWith('/workspace');
function localWorkDate() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return now.getFullYear() + '-' + month + '-' + day;
}
let today = connectedWorkspace ? localWorkDate() : '2026-12-21';
const day=(d,n=0)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10),md=d=>d==today?'오늘':d.slice(5).replace('-','.'),weekday=d=>'일월화수목금토'[new Date(d).getUTCDay()],uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,6),clone=x=>JSON.parse(JSON.stringify(x))
const account = window.dfSession?.user;
const readOnly = account?.role === '조회자';
const key = account ? 'deepflow-user-' + account.id + '-' + account.area : 'deepflow-demo-v5.1'
let db,local=true
try{db=JSON.parse(localStorage.getItem(key))}catch{local=false}

function blank(t=-1,d=today) {
  return {id:uid(),t,d,type:0,what:'',result:'',next:'',rule:0,c:null,method:'',memo:'',who:'분석자 A',members:'A',url:''};
}
if(!db) db = connectedWorkspace
  ? {tasks:[], logs:[], drafts:[], stars:[], saved:[], review:[], dense:false, cards:false, collapsed:false}
  : sampleWorkspace();
if (account) db.drafts = db.drafts.filter(row => row.taskId || row.t < 0);
let page=0,date=today,focusId=-1,tab=0,filter=0,sort=0,chosen=new Set(),pick=new Set(),timer,search={q:'',scope:0,mode:-1,start:'',end:'',unit:'',sensor:'',step:'',recipe:''},groups=false,rev=0
const T=db.tasks,L=db.logs,latest=t=>L.find(x=>x.t==t),draft=id=>db.drafts.find(o=>o.id===id),status=t=>tag(states[T[t].s],'c'+T[t].s,true),name=t=>T[t]?.n||'업무 미선택',tile=t=>`<span class="sq c${[2,0,4,3,5,1][t%6]}">${ic(symbols[t%8])}</span>`
// Each tab only writes rows changed since it read them. An unchanged row in
// a stale tab must never overwrite (or resurrect) another tab's work.
const draftPrefix = 'df-draft:' + encodeURIComponent(key) + ':';
const draftBase = new Map();
const legacyDrafts = new Map();
const conflictingIds = new Set();
const uncertainIds = new Set();
let draftConflict = false, damagedDrafts = 0, draftSavedAt = '', savingDrafts = 0;
const serverDrafts = account && !readOnly && Array.isArray(window.dfSession.drafts);
function readDrafts(){
  const rows = [];
  for(let i=0;i<localStorage.length;i++){
    const k = localStorage.key(i);
    if(!k?.startsWith(draftPrefix)) continue;
    const raw = localStorage.getItem(k);
    try {
      const {row,order} = JSON.parse(raw);
      if(typeof row?.id !== 'string' || !/^[a-z0-9-]{1,80}$/.test(row.id) ||
         k !== draftPrefix+row.id || !Number.isSafeInteger(order) ||
         typeof row.what !== 'string' || typeof row.d !== 'string') throw new Error();
      legacyDrafts.set(row.id,raw);
      rows.push({row,order});
    } catch { damagedDrafts++; }
  }
  db.drafts = [...db.drafts.filter(row=>!legacyDrafts.has(row.id)),
    ...rows.sort((a,b)=>b.order-a.order).map(item=>item.row)];
}
function mergeBrowserDrafts(browserRows, records){
  const migrated = new Set();
  for(const {row,version} of records){
    draftBase.set(row.id,{version,json:JSON.stringify(row)});
    if(row.migratedFrom) migrated.add(JSON.stringify({...row,id:row.migratedFrom}));
  }
  // A failed local cleanup may leave the same migration input on every reload.
  const copies = [];
  for(const old of browserRows){
    const base = draftBase.get(old.id);
    if(!base) copies.push(old);
    else if(JSON.stringify(old)!==base.json){
      const copy = {...old,migratedFrom:old.id};
      if(!migrated.has(JSON.stringify(copy))) copies.push({...copy,id:uid()});
    }
  }
  return [...copies,...records.map(item=>item.row)];
}
function hasUnsavedDrafts(){
  return uncertainIds.size > 0 || draftBase.size !== db.drafts.length ||
    db.drafts.some(row => draftBase.get(row.id)?.json !== JSON.stringify(row));
}
if(account && !serverDrafts) db.drafts = [];
if(serverDrafts){
  try { readDrafts(); } catch { local=false; }
  db.drafts = mergeBrowserDrafts(db.drafts,window.dfSession.drafts);
  window.addEventListener('beforeunload', event=>{
    if(hasUnsavedDrafts()){
      event.preventDefault();
      event.returnValue = true;
    }
  });
}
async function writeDrafts(){
  const pending = new Map(db.drafts.map(row=>[row.id,row]));
  draftConflict = false;
  for(const id of new Set([...draftBase.keys(), ...uncertainIds, ...Array.from(pending.keys()).reverse()])){
    const row = pending.get(id) ?? null;
    const base = draftBase.get(id);
    const json = JSON.stringify(row);
    if(conflictingIds.has(id)){
      draftConflict = true;
      continue;
    }
    if(base?.json===json && !uncertainIds.has(id)) continue;
    // A lost response can mean SQLite committed even if the client saw a failure.
    uncertainIds.add(id);
    const response = await workspaceApi.saveDraft(id,base?.version ?? 0,row);
    if(response.status===409){
      conflictingIds.add(id);
      draftConflict = true;
      continue;
    }
    if(!response.ok) throw new Error('초안 저장 실패');
    const {version} = await response.json();
    uncertainIds.delete(id);
    if(row) draftBase.set(id,{version,json});
    else draftBase.delete(id);
    draftSavedAt = new Date().toTimeString().slice(0,8);
  }
}
function draftSaveLabel() {
  if(draftConflict) return '다른 탭에서 변경한 초안이 있어요. 이 탭의 내용을 복사한 후 새로고침하세요.';
  if(!local) return '자동 저장 실패 · 창을 닫기 전에 내용을 복사하세요';
  const warning = damagedDrafts ? '손상된 초안 '+damagedDrafts+'건 제외 · ' : '';
  if(savingDrafts) return warning + '저장 중…';
  return warning + (serverDrafts ? 'DB 자동 저장' : '브라우저 자동 저장') + (draftSavedAt ? ' 완료 · ' + draftSavedAt : '');
}
function showDraftStatus(){
  const status = $('#draftSaveStatus');
  if(status){
    status.dataset.failed = String(!local || draftConflict);
    status.textContent = draftSaveLabel();
  }
}
let draftQueue = Promise.resolve();
function withDraftLock(work){
  if(account && navigator.locks) return navigator.locks.request(draftPrefix,work);
  if(!account) return work();
  draftQueue = draftQueue.then(work,work);
  return draftQueue;
}
async function save(){
  savingDrafts++;
  showDraftStatus();
  try { await withDraftLock(persistNow); }
  finally { savingDrafts--; showDraftStatus(); }
}
async function persistNow(){
  try {
    if(serverDrafts) await writeDrafts();
    if(!draftConflict){
      const previous = account && !serverDrafts ? JSON.parse(localStorage.getItem(key))?.drafts : [];
      localStorage.setItem(key,JSON.stringify(account ? {...db,drafts:previous || []} : db));
      for(const [id,raw] of legacyDrafts){
        if(localStorage.getItem(draftPrefix+id)===raw) localStorage.removeItem(draftPrefix+id);
        legacyDrafts.delete(id);
      }
    }
    local = true;
  } catch { local = false; }
  showDraftStatus();
}
function msg(s){let el=$('#toast');el.textContent=s;clearTimeout(timer);timer=setTimeout(()=>el.textContent='',3000)}
function menu(){$('aside').classList.toggle('open');$('#veil').hidden=!$('#veil').hidden}
