// Each tab only writes rows changed since it read them. An unchanged row in
// a stale tab must never overwrite (or resurrect) another tab's work.
const draftPrefix = 'df-draft:' + encodeURIComponent(key) + ':';
const draftBase = new Map();
const legacyDrafts = new Map();
const conflictingIds = new Set();
const uncertainIds = new Set();
let draftProblem = '';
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
  window.hasPendingDaily = hasUnsavedDrafts;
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
    if (row && (base || !row.migratedFrom) && base?.json !== JSON.stringify(row) && !uncertainIds.has(id)) row.updated = new Date().toISOString();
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
    if(!response.ok){
      draftProblem = response.status===401 || response.status===403
        ? '로그인과 권한을 확인하세요. 작성 내용을 복사한 뒤 다시 로그인하세요.'
        : (await response.json()).error;
      throw new Error('초안 저장 실패');
    }
    const {version} = await response.json();
    if(version!==(base?.version ?? 0)+1) throw new Error('저장 응답 확인 필요');
    uncertainIds.delete(id);
    if(row) draftBase.set(id,{version,json});
    else draftBase.delete(id);
    draftSavedAt = new Date().toTimeString().slice(0,8);
  }
}
function draftSaveLabel() {
  if(draftConflict) return '다른 탭에서 변경한 초안이 있어요. 충돌을 확인하세요.';
  if(!local) return '자동 저장 실패 · '+(draftProblem || '연결을 확인하고 다시 시도하세요. 창을 닫기 전 내용을 복사하세요.');
  const warning = damagedDrafts ? '손상된 초안 '+damagedDrafts+'건 제외 · ' : '';
  if(savingDrafts) return warning + '저장 중…';
  return warning + (serverDrafts ? 'DB 자동 저장' : '브라우저 자동 저장') + (draftSavedAt ? ' 완료 · ' + draftSavedAt : '');
}
function showDraftStatus(){
  const conflict = $('#mergeDraft');
  if (conflict) conflict.hidden = !draftConflict;
  const retry = $('#retryDraft');
  if(retry){
    retry.hidden = local || draftConflict;
    retry.disabled = savingDrafts > 0;
  }
  const status = $('#draftSaveStatus');
  if(status){
    status.dataset.failed = String(!local || draftConflict);
    status.textContent = draftSaveLabel();
    for(const row of document.querySelectorAll('[data-card-save]')) row.innerHTML = cardSaveState(row.dataset.cardSave);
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
  draftProblem = '';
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
