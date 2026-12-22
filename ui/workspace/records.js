let approvedRows = [];
let approvedStatus = 'SQLite 기록을 불러오는 중…';
let approvedRequest = 0;
const selectedRecords = new Set();

function liveCompareButton(){
  return '<button id="compareRecords" class="pri" onclick="compareRecords()" disabled>'+
    ic('compare')+'선택 비교 <span id="compareCount">0</span></button>';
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
  const byId = new Map(approvedRows.map(row=>[row.activity_id,row]));
  tray.innerHTML='<small>선택 순서</small>'+Array.from(selectedRecords,id=>{
    const row=byId.get(id);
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
  for(const key of keys) add(key,r=>Object.hasOwn(r.conditions || {},key) ? r.conditions[key] : '');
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
  const byId=new Map(approvedRows.map(row=>[row.activity_id,row]));
  const records=Array.from(selectedRecords,id=>byId.get(id)).filter(Boolean);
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

async function loadApproved() {
  const request = ++approvedRequest;
  try {
    const response = await workspaceApi.history();
    if (!response.ok) throw new Error();
    const rows = await response.json();
    if (request !== approvedRequest) return;
    approvedRows = rows;
    const allowed = new Set(rows.map(row=>row.activity_id));
    for(const id of selectedRecords) if(!allowed.has(id)) selectedRecords.delete(id);
    approvedStatus = '';
  } catch {
    if (request !== approvedRequest) return;
    approvedRows = [];
    approvedStatus = 'SQLite 기록을 불러오지 못했어요.';
  }
  displayApproved();
}

function matchesApproved(row) {
  const s = search;
  if ((s.start && row.work_date < s.start) || (s.end && row.work_date > s.end)) return false;
  if (s.mode >= 0 && s.mode !== row.mode) return false;
  const dimensions = [['unit','호기'], ['recipe','Recipe'], ['step','Step'], ['sensor','Sensor']];
  for (const [input, field] of dimensions) {
    const values = String(row.conditions[field] || '').toLowerCase().split(/[,/]/).map(value => value.trim());
    if (s[input] && !s[input].toLowerCase().split(',').every(term => values.includes(term.trim()))) return false;
  }
  const conditions = Object.entries(row.conditions).map(pair => pair.join(' ')).join(' ');
  const result = [row.observation, row.result].join(' ');
  const text = s.scope === 1 ? conditions : s.scope === 2 ? result :
    [row.task, row.body, result, conditions, row.next_action, row.area, row.author, row.owners,
      row.sheet, row.cell, row.method, row.memo, row.kind, row.kpi_no && '#' + row.kpi_no, row.related_kpis].join(' ');
  return (s.scope !== 1 || !!conditions) &&
    s.q.toLowerCase().trim().split(/\s+/).every(term => text.toLowerCase().includes(term));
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
        approvedRows.filter(row => row.work_date === count.dataset.recordDay).length + '건';
    }
  }
  const rows = approvedRows.filter(row => page === 1 ? row.work_date === date : matchesApproved(row));
  const latestDate = approvedRows[0]?.work_date;
  const jump = page === 1 && latestDate && latestDate !== date ?
    B('최근 저장 업무일 · ' + esc(latestDate), 'changeDate(approvedRows[0].work_date)', 'link') : '';
  const entries = rows.map(page===4 ? selectableEntry : approvedEntry).join('');
  panel.innerHTML = '<div class="between"><h2>저장된 기록' +
    (approvedStatus ? '' : ' · ' + rows.length + '건') + '</h2><div>' + jump +
    B('새로고침', 'loadApproved()', 'link') + '</div></div>' +
    (page===4 ? '<div class="row sp" id="comparisonTray" hidden></div>' : '') +
    (approvedStatus ? empty(approvedStatus) : entries || empty('해당하는 저장 기록이 없어요.'));
  if(page===4) updateComparison();
}

function approvedEntry(row) {
  return     '<div class="box">' + B(esc(row.task), 'openApproved(' + Number(row.activity_id) + ')', 'name') +
    '<small>' + esc([row.work_date, row.kpi_no && '#' + row.kpi_no, recordSource(row)].filter(Boolean).join(' · ')) +
    '</small><p class="note">' + esc(row.body) + '</p></div>'
}

function recordSource(row) {
  return row.origin === 'Daily' ? 'Daily 작성' : row.sheet + '!' + row.cell;
}

function openApproved(id) {
  const row = approvedRows.find(record => record.activity_id === id);
  if (!row) return;
  const fields = [['업무일',row.work_date],['KPI',row.kpi_no],['수행 내용',row.body],
    ['관찰',row.observation],['결과',row.result],['다음 계획',row.next_action],
    ['분석 조건',Object.entries(row.conditions).map(pair => pair.join(' · ')).join('\n')],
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
    const response = await workspaceApi.versions(-id);
    if (!response.ok) throw new Error();
    const versions = await response.json();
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
