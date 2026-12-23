let approvedRows = [];
let approvedStatus = 'SQLite 기록을 불러오는 중…';
let approvedRequest = 0;
const selectedRecords = new Set();

function liveCompareButton(){
  return '<button id="compareRecords" class="pri" onclick="compareRecords()" disabled>'+
    ic('compare')+'선택 비교 <span id="compareCount">0</span></button>';
}

function comparisonSelection(){
  const byId = new Map([...comparedRows,...approvedRows].map(row=>[row.activity_id,row]));
  return Array.from(selectedRecords,id=>byId.get(id)).filter(Boolean);
}

function updateComparison(){
  const button = $('#compareRecords');
  if(!button) return;
  $('#compareCount').textContent = selectedRecords.size + '건';
  button.disabled = !!approvedStatus || selectedRecords.size < 2;
  button.title = button.disabled ? '두 건 이상 선택하세요.' : '선택 순서대로 비교합니다.';
  const tray = $('#comparisonTray');
  if(!tray) return;
  tray.hidden = !selectedRecords.size || !!approvedStatus;
  if(tray.hidden) return;
  tray.innerHTML='<small>선택 순서</small>'+comparisonSelection().map(row=>{
    const id=row.activity_id;
    const label=row.work_date+' · '+row.task+' · '+referenceLabel(row);
    return B(esc(label)+' ×','removeComparison('+Number(id)+')','tag',label+' 선택 해제');
  }).join('');
}

function referenceLabel(row){
  return (row.origin==='Daily' ? 'Daily' : '이관')+' #'+Math.abs(row.activity_id);
}

function removeComparison(id){
  selectedRecords.delete(id);
  displayApproved();
}

function clearComparison(){
  selectedRecords.clear();
  displayApproved();
}

function selectableEntry(row){
  const id = Number(row.activity_id);
  return '<div class="recordChoice"><input type="checkbox" aria-label="'+
    esc(row.work_date+' '+row.task+' 비교 선택')+'" '+(selectedRecords.has(id)?'checked':'')+
    ' onchange="check(selectedRecords,'+id+',this.checked);updateComparison()">'+approvedEntry(row)+'</div>';
}

function conditionDisplay(row,key) {
  const sets=row.condition_sets
  if (sets?.length===2 && sets[0][key]!==sets[1][key]) {
    return 'A · '+sets[0][key]+' / B · '+sets[1][key]
  }
  return Object.hasOwn(row.conditions || {},key) ? row.conditions[key] : ''
}

function comparisonRows(records){
  const rows=[];
  function add(label,read){
    const values=records.map(row=>String(read(row) ?? ''));
    if(values.some(value=>value!=='')) rows.push({label,values,changed:new Set(values).size>1});
  }
  add('업무',r=>r.task);
  add('KPI',r=>r.kpi_no);
  add('업무 영역',r=>r.area);
  add('작성자',r=>r.author);
  add('활동 유형',r=>r.kind);
  add('분석 유형',r=>modes[r.mode]);
  const keys=new Set(records.flatMap(row=>Object.keys(row.conditions || {})));
  for(const key of keys) add(key,r=>conditionDisplay(r,key));
  add('분석 방법',r=>r.method);
  add('수행 내용',r=>r.body);
  add('관찰',r=>r.observation);
  add('결과',r=>r.result);
  add('다음 계획',r=>r.next_action);
  add('메모',r=>r.memo);
  add('근거 자료',r=>r.url);
  return rows;
}

function compareRecords(){
  const records=comparisonSelection();
  if(records.length<2) return msg('두 건 이상 선택하세요.');
  const rows=comparisonRows(records);
  const headers=records.map(row=>'<th scope="col">'+esc(row.work_date)+'<br>'+esc(row.task)+
    '<br><small>'+referenceLabel(row)+(row.origin==='Daily' ? '' : ' · '+esc(recordSource(row)))+'</small></th>').join('');
  modal('분석 이력 비교 · '+records.length+'건',
    '<div class="between sp"><label class="row"><input type="checkbox" id="onlyChanges">차이점만 표시</label>'+
    '<small>값이 다른 항목 '+rows.filter(row=>row.changed).length+'개</small></div>'+
    '<div class="scroll sp"><table class="compare liveCompare"><thead><tr><th scope="col">항목</th>'+headers+
    '</tr></thead><tbody></tbody></table></div><small>빈 값은 — 로 표시합니다. 조건과 결과는 저장 당시의 원문입니다.</small>',
    B('닫기','closeModal()','btn'));
  dlg.style.width='min(1120px,96vw)';
  const toggle=$('#onlyChanges');
  function draw(){
    const visible=rows.filter(row=>!toggle.checked || row.changed);
    dlg.querySelector('tbody').innerHTML=visible.map(row=>'<tr class="'+(row.changed?'changed':'')+
      '"><th scope="row">'+esc(row.label)+'</th>'+row.values.map(value=>'<td>'+esc(value||'—')+'</td>').join('')+'</tr>').join('') ||
      '<tr><td colspan="'+(records.length+1)+'">비교 항목이 모두 같습니다.</td></tr>';
  }
  toggle.onchange=draw;
  draw();
}

let historyInfo = {};
let searchTimer;
let comparedRows = [];
function searchApproved(){
  clearTimeout(searchTimer);
  if(['kpi','task'].includes(search.basis)){
    ++approvedRequest;
    searchTimer=setTimeout(()=>{ if(page===4) searchDefaults() },120);
    return;
  }
  ++approvedRequest;
  $('#relatedDefaults')?.replaceChildren();
  approvedStatus = 'SQLite 기록을 불러오는 중…';
  displayApproved();
  searchTimer = setTimeout(()=>{ if(page===4) loadApproved(); }, 120);
}

async function loadApproved(number=1,task=null) {
  clearTimeout(searchTimer);
  const request = ++approvedRequest;
  const currentPage = page;
  if(page===4 && task===null && search.start && search.end && search.start>search.end){
    approvedStatus='종료일을 시작일과 같거나 이후로 선택하세요.';
    displayApproved();
    return;
  }
  if(page===4 && task===null) searchRelatedDefaults();
  const params = task!==null ? {task} : page===1 ? {day:date} :
    {...search,page:number,selected:[...selectedRecords]};
  approvedStatus = 'SQLite 기록을 불러오는 중…';
  displayApproved();
  try {
    const info = await workspaceApi.historyPage(params);
    if (request !== approvedRequest || currentPage!==page) return;
    historyInfo = info;
    approvedRows = info.rows;
    if(info.selected){
      comparedRows = info.selected;
      const allowed = new Set(comparedRows.map(row=>row.activity_id));
      for(const id of selectedRecords) if(!allowed.has(id)) selectedRecords.delete(id);
    }
    approvedStatus = '';
  } catch {
    if (request !== approvedRequest || currentPage!==page) return;
    approvedRows = [];
    historyInfo = {};
    approvedStatus = 'SQLite 기록을 불러오지 못했어요.';
  }
  displayApproved();
}

function approvedPanel() {
  return connectedWorkspace ? '<section id="approvedPanel" class="panel top" tabindex="-1" aria-label="저장된 기록"></section>' : '';
}

function displayApproved() {
  const panel = $('#approvedPanel');
  if (!panel) return;
  if (page === 1) {
    for (const count of main.querySelectorAll('[data-record-day]')) {
      count.textContent = approvedStatus ? '—' :
        (historyInfo.counts?.[count.dataset.recordDay] || 0) + '건';
    }
  }
  const rows = approvedRows;
  const latestDate = historyInfo.latest;
  const jump = page === 1 && latestDate && latestDate !== date ?
    B('최근 저장 업무일 · ' + esc(latestDate), 'changeDate(historyInfo.latest)', 'link') : '';
  panel.innerHTML = '<div class="between"><h2>저장된 기록' +
    (approvedStatus ? '' : ' · ' + historyInfo.total + '건') + '</h2><div>' + jump +
    B('새로고침', 'loadApproved()', 'link') + '</div></div>' +
    (page===4 ? '<div class="row sp" id="comparisonTray" hidden></div>' : '') +
    (approvedStatus ? empty(approvedStatus) : rows.length ? '' : empty('해당하는 저장 기록이 없어요.'));
  if(!approvedStatus && rows.length) appendPages(panel,rows,
    visible=>visible.map(page===4 ? selectableEntry : approvedEntry).join(''),
    historyInfo.size || 100, page===4 ? {total:historyInfo.total,page:historyInfo.page,load:loadApproved} : null);
  if(page===4) updateComparison();
}

function approvedEntry(row) {
  const equipment=['설비 분류','설비명','호기'].filter(k=>row.conditions?.[k])
    .map(k=>k+' '+conditionDisplay(row,k)).join(' · ')
  return '<div class="box recordItem">' + B(esc(row.task), 'openApproved(' + Number(row.activity_id) + ')', 'name') +
    '<small>' + esc([row.work_date, row.kpi_no && '#' + row.kpi_no, recordSource(row)].filter(Boolean).join(' · ')) +
    '</small>' + (equipment ? '<div><small>'+esc(equipment)+'</small></div>' : '') +
    '<p class="note">' + esc(row.body) + '</p></div>'
}

function recordSource(row) {
  return row.origin === 'Daily' ? 'Daily 작성' : row.sheet + '!' + row.cell;
}

function openApproved(id) {
  const row = approvedRows.find(record => record.activity_id === id);
  if (!row) return;
  const fields = [['업무일',row.work_date],['KPI',row.kpi_no],['수행 내용',row.body],
    ['관찰',row.observation],['결과',row.result],['다음 계획',row.next_action],
    ['분석 조건',Object.keys(row.conditions).map(key => key+' · '+conditionDisplay(row,key)).join('\n')],
    ['원작성자',row.author],['담당자',row.owners],['검토자',row.reviewer],['활동 유형',row.kind],['방법',row.method],['메모',row.memo],['근거 자료',row.url],['출처',recordSource(row)]];
  const content = fields.filter(([,v]) => v).map(([label,v]) =>
    '<div class="box"><small>'+label+'</small><p class="note">'+esc(v)+'</p></div>').join('');
  const native = row.origin === 'Daily';
  const actions = native ? B('변경 이력', 'openRecordVersions(' + id + ')', 'btn') +
    (row.can_edit ? B('수정', 'editDailyRecord(' + id + ')', 'pri') : '') : '';
  modal(esc(row.task), (native ? '<p class="muted">버전 ' + row.version + '</p>' : '') + content, actions);
}

function editDailyRecord(id) {
  const row = approvedRows.find(record => record.activity_id === id && record.origin === 'Daily');
  if (!row) return;
  modal('Daily 기록 수정', '<form id="recordEdit" onsubmit="saveDailyRevision(event,' + id + ',' + row.version + ')">' +
    '<label class="top">수행 내용<textarea id="revisionBody" rows="4" required>' + esc(row.body) + '</textarea></label>' +
    '<label class="sp">결과<textarea id="revisionResult" rows="3">' + esc(row.result) + '</textarea></label>' +
    '<label class="sp">수정 사유<textarea id="revisionReason" rows="2" required></textarea></label></form>',
    B('취소', 'if(!publishing)openApproved(' + id + ')', 'btn') +
    '<button class="pri" type="submit" form="recordEdit">수정 저장</button>');
}

async function saveDailyRevision(event, id, version) {
  event.preventDefault();
  if (publishing) return;
  const submit = dlg.querySelector('[form="recordEdit"]');
  const body = $('#revisionBody').value;
  const result = $('#revisionResult').value;
  const reason = $('#revisionReason').value.trim();
  if (!body.trim() || !reason) {
    $('#err').textContent = '수행 내용과 수정 사유를 입력하세요.';
    return;
  }
  publishing = true;
  submit.disabled = true;
  try {
    const response = await workspaceApi.revise(-id, version, body, result, reason);
    const saved = await response.json();
    if (!response.ok) {
      $('#err').textContent = saved.error || '수정 내용을 저장하지 못했어요.';
      return;
    }
    const row = approvedRows.find(record => record.activity_id === id);
    if (row) Object.assign(row, {body, result, version: saved.version});
    displayApproved();
    openApproved(id);
    if(page===4) loadApproved(historyInfo.page);
    msg('수정 내용을 저장했어요.');
  } catch {
    $('#err').textContent = '수정 내용을 저장하지 못했어요. 연결을 확인하세요.';
  } finally {
    publishing = false;
    submit.disabled = false;
  }
}

async function openRecordVersions(id) {
  modal('변경 이력', '<div id="recordVersions" role="status">변경 이력을 불러오는 중…</div>',
    B('상세로 돌아가기', 'openApproved(' + id + ')', 'btn'));
  const panel = $('#recordVersions');
  try {
    const versions = await workspaceApi.versions(-id);
    panel.innerHTML = versions.map(change =>
      '<section class="box"><h3>버전 ' + (change.version - 1) + ' → ' + change.version + '</h3>' +
      '<p>수정자 · ' + esc(change.editor || '미기록') + '</p><p>수정 사유 · ' + esc(change.reason) + '</p><small>수정 시각 (UTC) · ' + esc(change.changed_at) + '</small>' +
      '<div class="sp"><small>이전 수행 내용</small><p class="note">' + esc(change.previous.body) + '</p></div>' +
      '<div><small>이전 결과</small><p class="note">' + esc(change.previous.result || '—') + '</p></div></section>'
    ).join('') || empty('아직 변경 이력이 없어요.');
  } catch {
    panel.textContent = '변경 이력을 불러오지 못했어요.';
  }
}
