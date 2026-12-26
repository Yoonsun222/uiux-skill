let approvedRows = [];
let approvedStatus = '확정 기록을 불러오는 중…';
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
  tray.innerHTML='<small>비교 선택 순서</small>'+comparisonSelection().map(row=>{
    const id=row.activity_id;
    const label=row.work_date+' · '+row.task+' · '+referenceLabel(row);
    return B(esc(label)+' ×','removeComparison('+Number(id)+')','chip line',label+' 선택 해제');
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
  return '<article class="recordChoice"><input type="checkbox" aria-label="'+
    esc(row.work_date+' '+row.task+' 비교 선택')+'" '+(selectedRecords.has(id)?'checked':'')+
    ' onchange="check(selectedRecords,'+id+',this.checked);updateComparison()"><div class="grow">'+
    '<div class="between"><div class="row">'+itemStar('activity',row)+'<time class="blue">'+row.work_date+'</time>'+kpiChip(row)+
    B(marked(row.task),'openApproved('+id+')','name')+sourceChip(row)+chip(row.kind)+'</div>'+
    (row.task_id ? B('업무 이력 열기 '+ic('arrow'),'openTaskPage('+Number(row.task_id)+')','link') : '')+'</div>'+
    '<p class="note recordBody">'+marked(row.body)+'</p>'+
    (row.result || row.observation ? '<p class="note muted">'+marked(row.result || row.observation)+'</p>' : '')+
    conditionFold(row)+
    '<div class="between recordMeta">'+(row.url ? '<span class="mono blue">'+esc(row.url)+'</span>' : '<span></span>')+
    '<small>작성: '+esc(row.author || '미기록')+(row.owners ? ' · 참여: '+esc(row.owners) : '')+'</small></div></div></article>';
}

function marked(value){
  const text=String(value ?? '');
  const terms=[...new Set(search.q.trim().split(/\s+/).filter(term=>term.length>1))]
    .map(term=>term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
  if(!terms.length) return esc(text);
  return text.split(new RegExp('('+terms.join('|')+')','gi')).map((part,i)=>i%2 ? '<mark>'+esc(part)+'</mark>' : esc(part)).join('');
}

function kpiChip(row){
  return row.kpi_no ? chip('#'+row.kpi_no,'mono blue') : '';
}

function sourceChip(row){
  return row.origin==='Daily' ? chip('Daily 기록 · v'+row.version,'green') : chip('Excel 이관 · '+recordSource(row),'line');
}

function conditionLine(row){
  return Object.keys(row.conditions || {}).map(key=>conditionDisplay(row,key)).filter(Boolean).join(' · ');
}

// Compared records keep every target value behind one line. Plain conditions fit as chips.
function conditionFold(row){
  const keys=Object.keys(row.conditions || {}).filter(key=>row.conditions[key]);
  if(!keys.length) return '';
  const sets=row.condition_sets;
  if(!(sets?.length>1)) return '<div class="row">'+keys.map(key=>
    '<span class="chip line mono wrapText" title="'+esc(key)+'">'+esc(key)+' '+esc(conditionDisplay(row,key))+'</span>').join('')+'</div>';
  return '<details class="foldLine"><summary>'+ic('down')+'<b>분석 조건 비교 (대상 '+sets.length+'개)</b><span class="mono muted">'+esc(conditionLine(row))+
    '</span>'+chip(modes[row.mode] || '비교','green')+'</summary><div class="scroll"><table><thead><tr><th>대상</th>'+keys.map(key=>'<th>'+esc(key)+'</th>').join('')+
    '</tr></thead><tbody>'+sets.map((set,i)=>'<tr><th class="mono">'+(i ? String.fromCharCode(65+i) : 'A (기준)')+'</th>'+keys.map(key=>'<td class="mono '+
      (i && set[key]!==sets[0][key] ? 'blue' : '')+'">'+esc(set[key] || '—')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div></details>';
}

function conditionDisplay(row,key) {
  const sets=row.condition_sets
  if (sets?.some(set=>set[key]!==sets[0][key])) {
    return sets.map((set,i)=>String.fromCharCode(65+i)+' · '+set[key]).join(' / ')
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
  approvedStatus = '확정 기록을 불러오는 중…';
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
    {...search,filterArea,page:number,selected:[...selectedRecords]};
  approvedStatus = '확정 기록을 불러오는 중…';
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
    approvedStatus = '확정 기록을 불러오지 못했어요.';
  }
  displayApproved();
}

function approvedPanel() {
  return connectedWorkspace ? '<section id="approvedPanel" class="stack" tabindex="-1" aria-label="확정된 기록"></section>' : '';
}

function searchEntries(rows) {
  if (!search.groupTasks) return '<div class="panel flush lines">'+rows.map(selectableEntry).join('')+'</div>';
  const grouped = new Map();
  for (const row of rows) {
    const key = row.task_id ?? 'unlinked-'+row.activity_id;
    if (!grouped.has(key)) grouped.set(key,[]);
    grouped.get(key).push(row);
  }
  return [...grouped.values()].map(items=>'<details open class="panel flush"><summary class="panelHead"><b>'+
    esc(items[0].task)+'</b><small>현재 페이지 '+items.length+'건</small></summary><div class="lines">'+
    items.map(selectableEntry).join('')+'</div></details>').join('');
}

function displayApproved() {
  if (page === 9) return showPeriod();
  const panel = $('#approvedPanel');
  if (!panel) return;
  if (page === 1) {
    for (const count of main.querySelectorAll('[data-record-day]')) {
      count.textContent = approvedStatus ? '—' :
        (historyInfo.counts?.[count.dataset.recordDay] || 0) + '건';
    }
    if($('#approvedCount')) $('#approvedCount').textContent = approvedStatus ? '—' : historyInfo.total;
  }
  const rows = approvedRows;
  const latestDate = historyInfo.latest;
  const jump = page === 1 && latestDate && latestDate !== date ?
    B('최근 확정 업무일 · ' + esc(latestDate), 'changeDate(historyInfo.latest)', 'link') : '';
  panel.innerHTML = '<div class="between"><h2>' + (page===4 ? '활동 일치 결과' : '확정된 기록') +
    (approvedStatus ? '' : ' <span class="count">' + historyInfo.total + '건</span>') + '</h2><div class="row">' + jump +
    (page===4 ? '<small>확정한 Daily와 Excel 이관 기록 (개인 초안 제외)</small>'+seg(['활동별','동일 업무별 묶기'],Number(!!search.groupTasks),'search.groupTasks=!!@;loadApproved()') : '') +
    B('새로고침', 'loadApproved()', 'link') + '</div></div>' +
    (page===4 ? '<div class="row" id="comparisonTray" hidden></div>' : '') +
    (approvedStatus ? empty(approvedStatus) : rows.length ? '' : empty('해당하는 확정 기록이 없어요.'));
  if(!approvedStatus && rows.length) appendPages(panel,rows,
    visible=>page===4 ? searchEntries(visible) :
      '<div class="stack">'+visible.map(approvedEntry).join('')+'</div>',
    historyInfo.size || 100, page===4 ? {total:historyInfo.total,page:historyInfo.page,load:loadApproved} : null);
  if(page===4) updateComparison();
}

function approvedEntry(row) {
  const id = Number(row.activity_id);
  const column = (label, value) => '<div><small>' + label + '</small><p class="note">' + esc(value || '—') + '</p></div>';
  const conditions = conditionLine(row);
  return '<article class="recordCard panel flush"><div class="panelHead"><div class="row">' + itemStar('activity',row) + chip('확정됨 · 영역 공개','green') + kpiChip(row) +
    B(esc(row.task), 'openApproved(' + id + ')', 'name') + chip(row.kind,'line') + '</div><div class="row">' +
    (row.origin === 'Daily' ? row.version > 1 ? chip('v' + row.version + ' (수정됨)','line') : '' : chip('Excel 이관','line')) +
    '<time>' + row.work_date + '</time></div></div><div class="recordColumns">' +
    column('수행 내용',row.body) + column('관찰 결과',[row.observation,row.result].filter(Boolean).join('\n')) + column('다음 계획',row.next_action) +
    '</div><div class="draftFoot"><div class="row recordFacts">' +
    (conditions ? '<small>조건: <span class="mono">' + esc(conditions) + '</span></small>' : '') +
    '<small>작성: <b>' + esc(row.author || '미기록') + '</b></small>' +
    (row.owners ? '<small>참여자: <b>' + esc(row.owners) + '</b></small>' : '') +
    (row.url ? '<small>근거: <span class="mono blue">' + esc(row.url) + '</span></small>' : '') + '</div>' +
    (page === 1 && row.can_edit && row.task_id ? B(ic('copy') + '같은 업무로 새 초안 추가','draftFromRecord(' + id + ')','btn compact') : '') +
    '</div></article>';
}

function draftFromRecord(id) {
  const record = approvedRows.find(row => row.activity_id === id);
  if (record) beginDaily({id:record.task_id,title:record.task}, date, true);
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
  const knowledge = connectedWorkspace && row.task_id && (row.can_edit || account?.role==='관리자')
    ? B(ic('layers')+'지식 등록·수정','Insights.edit('+id+')','btn') : '';
  const actions = native ? B('변경 이력', 'openRecordVersions(' + id + ')', 'btn') +
    (row.can_edit ? B('수정', 'editDailyRecord(' + id + ')', 'pri') : '') : '';
  modal(esc(row.task), '<div class="row">' + kpiChip(row) + sourceChip(row) + '</div>' + content +
    (native && row.files?.length ? evidencePanel('activity',-id,false) : ''), knowledge+actions);
  if (dlg.querySelector('[data-evidence]')) loadEvidence(dlg.querySelector('[data-evidence]'));
}

function editDailyRecord(id) {
  const row = approvedRows.find(record => record.activity_id === id && record.origin === 'Daily');
  if (!row) return;
  modal('확정 기록 수정', '<form id="recordEdit" onsubmit="saveDailyRevision(event,' + id + ',' + row.version + ')">' +
    '<label class="top">수행 내용<textarea id="revisionBody" rows="4" required>' + esc(row.body) + '</textarea></label>' +
    '<label class="sp">결과<textarea id="revisionResult" rows="3">' + esc(row.result) + '</textarea></label>' +
    '<label class="sp">수정 사유<textarea id="revisionReason" rows="2" required></textarea></label></form>',
    B('취소', 'if(!publishing)openApproved(' + id + ')', 'btn') +
    '<button class="pri" type="submit" form="recordEdit">수정본 확정하기</button>');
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
    const form = $('#recordEdit');
    const response = await workspaceApi.revise(-id, Number(form.dataset.version || version), body, result, reason);
    const saved = await response.json();
    if (response.status===409 && saved.latest) {
      const latest = saved.latest;
      form.dataset.version = latest.version;
      form.querySelector('.revisionDiff')?.remove();
      form.insertAdjacentHTML('afterbegin','<div class="revisionDiff box stack"><b>다른 사용자가 저장한 최신본 v'+latest.version+
        '</b><p class="note">'+esc(latest.body)+'</p><p class="note">'+esc(latest.result)+'</p>'+
        '<small>아래 내 수정본에 필요한 내용을 합친 뒤 다시 저장하세요.</small>'+
        '<label class="checkLabel"><input type="checkbox" required>최신본과 비교했습니다</label></div>');
      submit.textContent = '병합한 수정본 저장';
      dlg.scrollTop = 0;
      return;
    }
    if (!response.ok) {
      $('#err').textContent = saved.error || '수정 내용을 저장하지 못했어요.';
      return;
    }
    const row = approvedRows.find(record => record.activity_id === id);
    if (row) Object.assign(row, {body, result, version: saved.version});
    if(page===5) showWorkspaceTasks();
    else if(page===11) loadTaskDetail();
    else if(page===15 || page===16) Insights.load();
    else displayApproved();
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
