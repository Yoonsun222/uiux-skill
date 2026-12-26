const foldedKpis = new Set();
function toggleKpi(index) {
  if (foldedKpis.has(index)) foldedKpis.delete(index);
  else foldedKpis.add(index);
  render();
  document.getElementById('kpi-toggle-' + index).focus();
}
let managedKpis = [];
let managedKpiNo;
const boardFilter = {q:'', sort:'registered', owner:'', member:'', area:'', hidden:new Set()};
let boardLimit = 40;
const boardViews = [['merged','board','합쳐서 보기'],['lanes','lanes','KPI별로 보기'],['table','tree','KPI 계층 표']];

function kpiPlanFields(kpi = {}) {
  return formField('KPI 담당자','assignee',kpi.assignee || '',{max:100,list:'ownerOptions'}) +
    formField('목표 기한','due_on',kpi.due_on || '',{type:'date'}) +
    '<label>우선순위<select name="priority">' +
    ['높음','보통','낮음'].map(level => '<option' + (level === (kpi.priority || '보통') ? ' selected' : '') +
      '>' + level + '</option>').join('') + '</select></label>';
}

function kpiProgress(kpi) {
  const total = kpi.tasks.length, done = kpi.tasks.filter(task => task.status === '완료').length;
  return {total, done, percent:total ? Math.floor(done * 100 / total) : 0};
}

function kpiDue(kpi) {
  const now = localWorkDate();
  return !kpi.closed_on && kpi.due_on && kpi.due_on <= now ? (kpi.due_on === now ? '오늘 마감' : '기한 지남') : '';
}

async function loadKpis() {
  const panel = $('#kpiRegistry');
  if (!panel) return;
  panel.innerHTML = '<p class="muted">KPI와 업무를 불러오는 중…</p>';
  try {
    const [rows,tasks] = await Promise.all([workspaceApi.kpis(),workspaceApi.tasks()]);
    if (panel !== $('#kpiRegistry')) return;
    managedKpis = rows.sort((a,b) => taskCollator.compare(a.no,b.no));
    workspaceTasks = tasks;
    fillBoardFilters();
    renderKpiRows();
  } catch {
    if (panel !== $('#kpiRegistry')) return;
    panel.innerHTML = empty('KPI 목록을 불러오지 못했어요.') + '<div>' + B('다시 시도', 'loadKpis()', 'btn') + '</div>';
  }
}

function boardGroups() {
  const members = new Map(workspaceTasks.map(task=>[task.id,task.members || []]));
  const rows = managedKpis.map(kpi => ({...kpi,tasks:kpi.tasks.map(task => ({...task,members:members.get(task.id) || [],area:kpi.area,kpi_title:kpi.title,closed_on:kpi.closed_on}))}));
  const loose = workspaceTasks.filter(task => !task.kpi_title && inArea(task));
  if (loose.length) rows.push({no:'',title:'일반 업무 (KPI 미연결)',area:filterArea,tasks:[...loose],effective:{}});
  return rows;
}

function fillBoardFilters() {
  $('#kpiTaskSort').value = boardFilter.sort;
  const groups = boardGroups();
  const choices = (id,label,current,values) => {
    const list = [...new Set(values.filter(Boolean))].sort(taskCollator.compare);
    if (current && !list.includes(current)) list.push(current);
    $(id).innerHTML = '<option value="">' + label + '</option>' + list.map(value =>
      '<option' + (value === current ? ' selected' : '') + '>' + esc(value) + '</option>').join('');
  };
  choices('#boardMember','참여자: 전체',boardFilter.member,workspaceTasks.filter(inArea).flatMap(t=>t.members || []));
  choices('#boardOwner','담당자: 전체',boardFilter.owner,groups.filter(inArea).flatMap(group => group.tasks.map(task => task.assignee)));
  choices('#boardArea','업무 영역: 전체',boardFilter.area,groups.map(group => group.area));
  $('#boardArea').hidden = Boolean($('.areaPicker')) || $('#boardArea').options.length < 3;
  $('#boardKpiList').innerHTML = groups.filter(inArea).map(group => '<label class="checkLabel"><input type="checkbox" value="' + esc(group.no) + '" ' + (boardFilter.hidden.has(group.no) ? '' : 'checked') +
    ' onchange="check(boardFilter.hidden,this.value,!this.checked);renderKpiRows()"><span class="mono blue">' + esc(group.no ? '#' + group.no : 'ETC') + '</span><span class="grow">' + esc(group.title) +
    '</span><span class="mono">' + group.tasks.length + '</span></label>').join('');
}

function showAllKpis(show) {
  boardFilter.hidden = new Set(show ? [] : boardGroups().map(group => group.no));
  for (const box of $('#boardKpiList').querySelectorAll('input')) box.checked = show;
  renderKpiRows();
}

function filteredGroups() {
  const terms = boardFilter.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const order = $('#kpiTaskSort').value;
  const matches = text => terms.every(term => text.toLowerCase().includes(term));
  return boardGroups().filter(group => !boardFilter.hidden.has(group.no) && (!boardFilter.area || group.area === boardFilter.area)).map(group => {
    const label = [group.no && '#' + group.no,group.title,group.area,group.assignee].join(' ');
    const own = !terms.length || matches(label);
    const tasks = group.tasks.filter(task => (!boardFilter.owner || task.assignee === boardFilter.owner) &&
      (!boardFilter.member || task.members?.includes(boardFilter.member)) &&
      (own || matches([label,'TASK-' + task.id,task.title,task.assignee,task.members,task.next_plan,...Object.values(task.effective || {})].join(' '))));
    return {...group,tasks:sortTasks(tasks,order),all:group.tasks,own:own && !boardFilter.owner && !boardFilter.member};
  }).filter(group => group.own || group.tasks.length);
}

function renderKpiRows() {
  const panel = $('#kpiRegistry');
  const available = boardGroups().filter(inArea);
  const total = available.length;
  const hidden = available.filter(k=>boardFilter.hidden.has(k.no)).length;
  $('#boardKpiLabel').textContent = 'KPI: ' + (hidden ? '선택 ' + Math.max(0,total - hidden) + ' / ' + total : '전체 (' + total + ')');
  const groups = filteredGroups();
  panel.innerHTML = '';
  if (!total) { panel.innerHTML = empty('등록된 KPI가 없어요.'); return; }
  if (!groups.length) { panel.innerHTML = empty('조건에 맞는 KPI와 업무가 없어요. 필터를 바꿔 보세요.'); return; }
  const view = db.board || 'merged';
  if (view === 'merged') panel.innerHTML = mergedBoard(groups);
  else if (view === 'lanes') {
    panel.innerHTML = '<div class="laneHead">' + taskStatusOrder.map((status,i) => '<span class="state' + i + '">' + status + '<b class="mono">' +
      groups.reduce((sum,group) => sum + group.tasks.filter(task => task.status === status).length,0) + '</b></span>').join('') + '</div>';
    appendPages(panel,groups,rows => '<div class="stack">' + rows.map(kpiLane).join('') + '</div>',20);
  } else appendPages(panel,groups,kpiTree,20);
}

function mergedBoard(groups) {
  const tasks = sortTasks(groups.flatMap(group => group.tasks),$('#kpiTaskSort').value);
  return '<div class="board">' + taskStatusOrder.map((status,i) => {
    const rows = tasks.filter(task => task.status === status);
    return '<section class="column state' + i + '" aria-label="' + status + '"><h2>' + status + '<b class="mono">' + rows.length + '</b></h2><div class="cardsList">' +
      (rows.slice(0,boardLimit).map(task => taskCard(task,true)).join('') || '<p class="columnEmpty">' + status + ' 업무 없음</p>') +
      (rows.length > boardLimit ? B('더 보기 (' + (rows.length - boardLimit) + '건)','boardLimit+=40;renderKpiRows()','btn') : '') + '</div></section>';
  }).join('') + '</div>';
}

function taskCard(task, withKpi = false) {
  const drafts = db.drafts.filter(row => row.taskId === task.id).length;
  const values = conditionValues(task);
  return '<button class="taskCard' + (drafts ? ' active' : '') + '" onclick="openTaskPage(' + Number(task.id) + ')">' +
    (withKpi ? '<span>' + chip(task.kpi_no ? '#' + task.kpi_no : 'KPI 미연결','mono') + '</span>' : '') +
    '<span class="between"><span class="mono blue">TASK-' + Number(task.id) + '</span>' + (drafts ? chip('초안 ' + drafts,'amber') : taskStateLabel(task.status)) + '</span>' +
    '<b class="taskTitle">' + esc(task.title) + '</b>' +
    (values.length ? '<span class="mono muted">' + esc(values.join(' · ')) + '</span>' : task.next_plan ? '<small class="clamp">' + esc(task.next_plan) + '</small>' : '') +
    '<span class="between cardFoot"><small>' + esc(task.assignee || '담당자 미지정') + ' · 활동 ' + Number(task.activities) + '</small><span class="mono muted">' + (task.expected_end_on ? '~ ' + task.expected_end_on.slice(5) : '종료 미정') + '</span></span></button>';
}

function kpiStateChip(kpi) {
  if (!kpi.no) return '';
  const {total,percent} = kpiProgress({tasks:kpi.all || kpi.tasks});
  return kpi.closed_on ? chip('종료','green') : total && percent === 100 ? chip('종료 검토','green') : kpi.initial_status==='미착수' && kpi.tasks.every(t=>t.status==='미착수') ? chip('미착수') : chip('운영 중','blue');
}

function kpiLane(group) {
  const {total,done,percent} = kpiProgress({tasks:group.all});
  return '<details class="kpiCard panel flush" open><summary class="panelHead"><span class="row">' + ic('down') + '<span class="mono blue">' + esc(group.no ? '#' + group.no : 'ETC') + '</span>' + chip(group.area) +
    '<b>' + esc(group.title) + '</b>' + kpiStateChip(group) + (kpiDue(group) ? chip(kpiDue(group),'red') : '') + '</span><span class="row"><span class="mono muted">완료 ' + done + '/' + total + ' (' + percent + '%)</span>' +
    (group.no ? B('KPI 상세 ' + ic('arrow'),'openManagedKpi(' + JSON.stringify(group.no) + ')','link') : '') + '</span></summary><div class="board">' +
    taskStatusOrder.map((status,i) => {
      const rows = group.tasks.filter(task => task.status === status);
      return '<div class="column state' + i + '"><div class="cardsList">' + (rows.map(task => taskCard(task)).join('') || '<p class="columnEmpty">' + status + ' 업무 없음</p>') + '</div></div>';
    }).join('') + '</div></details>';
}

function kpiTree(groups) {
  return '<div class="scroll"><table class="treeTable"><thead><tr><th>ID · 구분</th><th>KPI / 업무 제목</th><th>기준 조건</th><th>담당자 · 예상 종료</th><th>상태 · 이동</th></tr></thead><tbody>' + groups.map(group => {
    const {total,percent} = kpiProgress({tasks:group.all});
    return '<tr class="treeKpi"><td class="mono blue">' + esc(group.no ? '#' + group.no : 'ETC') + '</td><td><b>' + esc(group.title) + '</b></td><td class="mono">' + esc(conditionValues(group).join(' · ') || '—') +
      '</td><td>' + esc(group.assignee || '—') + (group.due_on ? ' · <span class="mono">' + group.due_on + '</span>' : '') + '</td><td>' + (group.no ? B((group.closed_on ? '종료' : '운영 중') + ' (' + percent + '%) ' + ic('arrow'),'openManagedKpi(' + JSON.stringify(group.no) + ')','link') : total + '건') + '</td></tr>' +
      group.tasks.map(task => '<tr><td class="mono muted treeChild">↳ TASK-' + Number(task.id) + '</td><td>' + B(esc(task.title),'openTaskPage(' + Number(task.id) + ')','name plain') + '</td><td class="mono muted">' +
        esc(conditionValues(task).join(' · ') || '—') + '</td><td>' + esc(task.assignee || '미지정') + ' · <span class="mono">' + esc(task.expected_end_on || '미정') + '</span></td><td>' + taskStateLabel(task.status) + '</td></tr>').join('');
  }).join('') + '</tbody></table></div>';
}

/* KPI detail */
function openManagedKpi(no) {
  managedKpiNo = no;
  go(10);
}

async function loadKpiDetail() {
  const no = managedKpiNo;
  try {
    const rows = await workspaceApi.kpis();
    if (page !== 10 || managedKpiNo !== no) return;
    managedKpis = rows.sort((a,b) => taskCollator.compare(a.no,b.no));
    render();
  } catch {
    if (page === 10) main.innerHTML = empty('KPI를 불러오지 못했어요.') + '<div>' + B('다시 시도','loadKpiDetail()','btn') + '</div>';
  }
}

function factRows(rows) {
  return '<dl class="facts">' + rows.map(([label,value,mono]) => '<div class="factRow"><dt>' + label + '</dt><dd class="' + (mono ? 'mono' : '') + '">' + (value || '미지정') + '</dd></div>').join('') + '</dl>';
}

function kpiDetail() {
  const kpi = managedKpis.find(item => item.no === managedKpiNo);
  if (!kpi) return title('KPI 상세') + empty('KPI를 불러오는 중이거나 찾을 수 없어요. KPI 관리에서 다시 선택하세요.');
  const manage = kpi.can_manage !== false && !readOnly;
  const editable = manage && !kpi.closed_on;
  const baseNo = no => no.replace(/@[0-9]{4}Q[1-4]$/,'');
  const earlier = managedKpis.filter(other=>other.no!==kpi.no && baseNo(other.no)===baseNo(kpi.no));
  const unfinished = kpi.tasks.filter(task => task.status !== '완료');
  const {total,done,percent} = kpiProgress(kpi);
  const counts = taskStatusOrder.map(status => status + ' ' + kpi.tasks.filter(task => task.status === status).length).join(' · ');
  const people = [...new Set(kpi.tasks.map(task => task.assignee).filter(Boolean))];
  const edit = label => editable ? B(ic('edit') + label,'editManagedKpi("edit")','btn compact') : '';
  return '<div class="stack slim">' + crumbs([['KPI 관리','go(2)'],[esc(kpi.area)],['#' + esc(kpi.no)]]) +
    '<div class="pageTitle rule"><div class="grow"><div class="row">' + itemStar('kpi',kpi) + chip('#' + kpi.no,'line mono blue') + kpiStateChip(kpi) + (kpiDue(kpi) ? chip(kpiDue(kpi),'red') : '') + '</div><h1>' + esc(kpi.title) + '</h1></div><div class="row">' +
    deleteAction('kpi',kpi) + (canExport ? B(ic('file') + 'Excel 내보내기',"exportRecords(this,{kind:'kpi',no:managedKpiNo},'KPI_' + managedKpiNo)",'btn') : '') + B('KPI 변경 이력','openManagementHistory("kpi",managedKpiNo)','btn') +
    (readOnly || kpi.closed_on ? '' : B(ic('plus') + '하위 업무 추가','openKpiTaskForm(' + JSON.stringify(kpi.no) + ')','btn')) +
    (!manage ? '' : kpi.closed_on ? B(ic('undo') + 'KPI 재개','editManagedKpi("reopen")','pri') : B(ic('done') + 'KPI 종료','editManagedKpi("close")','btn')) + '</div></div></div>' +
    '<div class="split"><div class="stack"><section class="panel stack tightStack"><div class="between"><h2>요청 배경 및 과제 목표</h2>' + edit('KPI 정보 수정') + '</div><p class="note">' +
    esc(kpi.description || '아직 등록된 배경 설명이 없어요.') + '</p></section>' +
    '<section class="panel stack tightStack"><h2>기본 공정 조건 (하위 업무 기본값)</h2>' + (defaultSummary(kpi) || '<p class="muted">등록된 기본 조건이 없어요.</p>') + '</section>' +
    '<section class="panel flush" id="kpiTasks"><div class="between pad"><h2>소속 업무 목록 <span class="count">' + total + '건</span></h2><small>' + counts + '</small></div><div class="lines topLine">' +
    (kpi.tasks.map(task => '<div class="line taskLine"><span class="mono blue">TASK-' + Number(task.id) + '</span>' + B(esc(task.title),'openTaskPage(' + Number(task.id) + ')','name plain grow') +
      '<small>' + esc(task.assignee || '미지정') + '</small><small class="mono">' + esc(task.expected_end_on || '종료 미정') + '</small>' + taskStateLabel(task.status) + '</div>').join('') || '<p class="pad muted">등록된 업무가 없어요.</p>') + '</div></section>' +
    (kpi.closed_on ? '<section class="panel stack tightStack"><h2>종료 결과</h2><small>종료일 · <span class="mono">' + esc(kpi.closed_on) + '</span></small><p class="note">' + esc(kpi.closure_summary) + '</p></section>' : '') +
    '</div><div class="stack"><section class="panel"><h2>담당자 및 일정</h2>' + factRows([['등록일',esc(kpi.registered),true],['주 담당자',esc(kpi.assignee)],['업무 담당자',esc(people.join(', '))],['우선순위',esc(kpi.priority || '보통')],['목표 기한',esc(kpi.due_on),true]]) +
    '<div class="dailyMeter bare"><small>업무 완료율</small><progress aria-label="업무 완료율" value="' + done + '" max="' + (total || 1) + '"></progress><span class="mono">' + (total ? percent + '% (' + done + '/' + total + ')' : '산정 전') + '</span></div></section>' +
    (earlier.length ? '<section class="panel stack tightStack"><h2>동일 번호 이력 '+earlier.length+'건</h2>'+
      earlier.map(other=>B(esc('#'+other.no+' · '+other.title),'openManagedKpi('+JSON.stringify(other.no)+')','name')).join('')+'</section>' : '')+
    (kpi.input_path ? '<div class="panel wrapText"><small>Input Sheet 경로</small><p>'+esc(kpi.input_path)+'</p></div>' : '')+
    '<section class="panel stack" data-trend="'+esc(kpi.no)+'"><h2>월별 업무 완료율</h2></section>' +
    evidencePanel('kpi',kpi.no,editable,'Input Sheet · KPI 첨부 파일') +
    (!kpi.closed_on && unfinished.length ? '<section class="notice stack slim"><b class="row">' + ic('warn') + '종료 전 미완료 업무 확인</b><span>미완료 업무가 ' + unfinished.length + '건 남아 있습니다. 모두 완료해야 KPI를 종료할 수 있습니다.</span>' +
      unfinished.slice(0,10).map(task => '<span class="between"><span class="mono">TASK-' + Number(task.id) + '</span><span>' + task.status + '</span></span>').join('') + (unfinished.length > 10 ? '<span>외 ' + (unfinished.length - 10) + '건</span>' : '') + '</section>' : '') + '</div></div>';
}

function editManagedKpi(action) {
  const kpi = managedKpis.find(item => item.no === managedKpiNo);
  if (!kpi) return;
  const fields = action === 'edit' ?
    formField('KPI 제목','title',kpi.title,{required:true}) + formField('요청 배경 및 과제 목표','description',kpi.description,{multiline:true}) +
    '<div class="formGrid three">' + kpiPlanFields(kpi) + '</div>' + defaultForm(kpi.defaults) :
    action === 'close' ?
      formField('종료일','closed_on',localWorkDate(),{type:'date',required:true}) +
      formField('종료 결과 요약','closure_summary','',{multiline:true,required:true}) :
      formField('KPI 재개 사유','reason','',{multiline:true,max:1000,required:true});
  const [form, actions] = managementForm(fields,'saveManagedKpi(event,' + JSON.stringify(action) + ')',
    {edit:'KPI 정보 저장',close:'KPI 종료 확정',reopen:'KPI 재개 확정'}[action]);
  modal({edit:'KPI 정보 수정',close:'KPI 종료',reopen:'KPI 재개'}[action],
    '<p class="muted">#' + esc(kpi.no) + ' · ' + esc(kpi.area) + '</p>' + form,actions);
  $('#managementForm').dataset.revision = kpi.revision;
}

function saveManagedKpi(event, action) {
  return postManagement(event,'kpi-management',{no:managedKpiNo,action},loadKpiDetail);
}

function setBoardView(view) {
  db.board = view;
  save();
  render();
  fillBoardFilters();
  renderKpiRows();
}

function kpi() {
  if (connectedWorkspace) {
    const view = db.board || 'merged';
    return '<div class="strip"><div class="between"><div class="row"><h1>KPI · 업무 현황 보드</h1>' +
      '<details class="menu"><summary class="btn compact">' + ic('list') + '<span id="boardKpiLabel">KPI: 전체</span>' + ic('down') + '</summary><div class="menuBody wideMenu"><div class="between"><small>표시할 KPI (중복 선택)</small><span class="row">' +
      B('전체 선택','showAllKpis(true)','link') + B('모두 해제','showAllKpis(false)','link') + '</span></div><div id="boardKpiList"></div></div></details>' +
      '<select id="boardArea" aria-label="업무 영역 필터" hidden onchange="boardFilter.area=this.value;renderKpiRows()"></select>' +
      '<select id="boardOwner" aria-label="담당자 필터" onchange="boardFilter.owner=this.value;renderKpiRows()"><option value="">담당자: 전체</option></select>' +
      '<select id="boardMember" aria-label="참여자 필터" onchange="boardFilter.member=this.value;renderKpiRows()"><option value="">참여자: 전체</option></select>' +
      '<select id="kpiTaskSort" aria-label="업무 정렬" onchange="boardFilter.sort=this.value;renderKpiRows()"><option value="registered">등록순</option>' + scheduleOptions() + '</select></div><div class="row"><div class="seg">' +
      boardViews.map(([key,icon,label]) => '<button class="' + (view === key ? 'on' : '') + '" aria-pressed="' + (view === key) + '" onclick="setBoardView(\'' + key + '\')">' + ic(icon) + label + '</button>').join('') + '</div>' +
      (readOnly ? '' : '<details class="menu right"><summary class="btn compact">' + ic('plus') + '새 KPI / 업무' + ic('down') + '</summary><div class="menuBody">' +
        B(ic('chart') + '<span><b>새 KPI 과제 등록</b><small>공정 조건, 목표, 초기 업무 일괄 등록</small></span>','openKpiForm()','menuItem') +
        B(ic('done') + '<span><b>하위 업무 신규 생성</b><small>기존 KPI에 실행 업무 추가</small></span>','openKpiTaskForm()','menuItem') +
        B(ic('trash') + '<span><b>휴지통</b><small>삭제한 KPI와 업무 복원</small></span>','openWorkTrash()','menuItem') + '</div></details>') +
      '</div></div></div><section id="kpiRegistry" class="stack" aria-live="polite"></section>';
  }
  const panels = [...kpis.keys()].slice(1).concat(0).map(index => {
    const tasks = T.map((task, id) => ({task, id})).filter(({task}) => task.k === index);
    const expanded = !foldedKpis.has(index);
    const rows = tasks.map(({task, id}) =>
      `<div class="between sp">${B(tile(id) + esc(task.n), 'focusTask(' + id + ')', focusId === id ? 'on' : 'name')}${status(id)}</div>`
    ).join('');
    return `<section class="panel"><h3><button class="kpiToggle" id="kpi-toggle-${index}" aria-expanded="${expanded}" aria-controls="kpi-list-${index}" onclick="toggleKpi(${index})">${esc(kpis[index])}<small>${tasks.length}건</small><span aria-hidden="true">${expanded ? '▾' : '▸'}</span></button></h3><div id="kpi-list-${index}" ${expanded ? '' : 'hidden'}>${rows || empty('등록된 업무가 없어요.')}</div></section>`;
  }).join('');
  return title('KPI 관리', '장비 A · KPI ' + (kpis.length - 1) + '개', B('업무 추가', 'editTask(-1)', 'pri')) +
    `<div class="layout wide top"><section>${panels}</section>${focusId >= 0 ? detail() : empty('업무를 선택하면 분석 목적과 누적 이력을 볼 수 있어요.')}</div>`;
}
