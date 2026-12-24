let workspaceTasks = [];
const taskStatusOrder = ['미착수','진행 중','대기','완료'];
const taskCollator = new Intl.Collator('ko', {numeric:true});

function scheduleOptions() {
  return '<option value="start_on">업무 시작일 빠른순</option><option value="-start_on">업무 시작일 늦은순</option>'+
    '<option value="expected_end_on">예상 종료일 빠른순</option><option value="-expected_end_on">예상 종료일 늦은순</option>';
}

function sortTasks(rows, order) {
  const descending = order.startsWith('-');
  const key = descending ? order.slice(1) : order;
  return rows.sort((a,b) => {
    if (order === 'registered') return a.id - b.id;
    const byName = taskCollator.compare(a.title,b.title) || a.id - b.id;
    if (order === 'reverse') return -byName;
    if (order === 'status') return taskStatusOrder.indexOf(a.status) - taskStatusOrder.indexOf(b.status) || byName;
    if (order === 'title') return byName;
    const missing = Number(!a[key]) - Number(!b[key]);
    return missing || (descending ? -1 : 1) * taskCollator.compare(a[key] || '',b[key] || '') || byName;
  });
}

function scheduleFields(task={}) {
  return '<div class="formGrid">'+formField('업무 시작일','start_on',task.start_on||'',{type:'date'})+
    formField('예상 종료일','expected_end_on',task.expected_end_on||'',{type:'date'})+'</div>';
}

function allTasks() {
  if (!connectedWorkspace || demoTaskView) return workspace();
  return title('전체 업무','열람할 수 있는 업무를 조건별로 찾고 상세 이력으로 이동합니다.') +
    `<section class="panel">
      <fieldset class="taskFilters" aria-label="업무 검색 및 정렬" disabled onchange="if(event.target.tagName==='SELECT') showWorkspaceTasks()">
        <label class="wide">업무 검색<input id="workspaceTaskQuery" type="search" placeholder="업무명, 영역, 담당자, KPI 번호·제목" oninput="showWorkspaceTasks()"></label>
        <label>보기<select id="workspaceTaskScope"><option value="all">전체 업무</option><option value="mine">내 담당 업무 (미완료)</option></select></label>
        <label>정렬<select id="taskSort"><option value="title">업무명순</option><option value="reverse">업무명 역순</option>${scheduleOptions()}
          <option value="status">상태순</option><option value="assignee">담당자순</option><option value="kpi_no">KPI 번호순</option></select></label>
        <label>상태<select id="taskState"><option value="">모든 상태</option>${taskStatusOrder.map(s=>'<option>'+s+'</option>').join('')}</select></label>
        <label>담당자<select id="taskOwner"></select></label>
        <label>KPI<select id="taskKpi"></select></label>
        <button class="btn" onclick="resetTaskFilters()">초기화</button>
      </fieldset></section><section id="workspaceTasks" class="stack tightStack" aria-live="polite"></section>`;
}

function resetTaskFilters() {
  $('#workspaceTaskQuery').value = '';
  for (const select of main.querySelectorAll('.taskFilters select')) select.selectedIndex = 0;
  showWorkspaceTasks();
}

function taskChoices(select, label, entries) {
  const previous = select.value;
  const previousLabel = select.selectedOptions[0]?.text;
  const choices = new Map(entries);
  const keys = [...choices.keys()].sort(taskCollator.compare);
  select.replaceChildren(new Option(label, ''), ...keys.map(key => new Option(choices.get(key), '=' + key)));
  // Keep the current filter visible even if editing moved its last task away.
  if (previous && !choices.has(previous.slice(1))) select.add(new Option(previousLabel, previous));
  if (previous) select.value = previous;
}

// Task details are a separate page. Keep the filters for the way back.
const taskFilterIds = ['workspaceTaskQuery','workspaceTaskScope','taskSort','taskState','taskOwner','taskKpi'];
let taskView = {};

async function loadWorkspaceTasks() {
  const panel = $('#workspaceTasks');
  if (!panel) return;
  panel.textContent = '업무를 불러오는 중…';
  const filters = $('.taskFilters');
  if (filters) filters.disabled = true;
  try {
    const tasks = await workspaceApi.tasks();
    if (panel !== $('#workspaceTasks')) return;
    workspaceTasks = tasks;
    if(!filters) return showWorkspaceTasks();
    taskChoices($('#taskOwner'), '모든 담당자', tasks.map(t => [t.assignee || '', t.assignee || '미지정']));
    taskChoices($('#taskKpi'), '모든 KPI', tasks.map(t => [t.kpi_no || '',
      t.kpi_no ? '#' + t.kpi_no + ' · ' + t.kpi_title : 'KPI 미연결']));
    for (const [id,value] of Object.entries(taskView)) {
      const field = $('#' + id);
      if (!field.options || [...field.options].some(option => option.value === value)) field.value = value;
    }
    filters.disabled = false;
    showWorkspaceTasks();
  } catch {
    panel.innerHTML = empty('업무를 불러오지 못했어요.') + B('다시 불러오기', 'loadWorkspaceTasks()', 'btn');
  }
}

function taskStateLabel(status) {
  return '<span class="taskBadge state' + taskStatusOrder.indexOf(status) + '">' + esc(status) + '</span>';
}

function showWorkspaceTasks() {
  const panel = $('#workspaceTasks');
  if (!panel) return;
  if(page===5) {
    const favorites=workspaceTasks.filter(task => task.favorite);
    const term=$('#favoriteQuery').value.trim().toLowerCase();
    const shown=favorites.filter(task=>[task.title,task.area,task.assignee,'#'+task.kpi_no,task.kpi_title].join(' ').toLowerCase().includes(term));
    panel.innerHTML='<h2>즐겨찾는 업무 · '+favorites.length+'건</h2>' +
      (favorites.length ? '' : empty('전체 업무에서 업무명 옆의 별표를 눌러 추가하세요.'));
    if(shown.length) appendPages(panel,shown,favoriteList);
    else if(favorites.length) panel.insertAdjacentHTML('beforeend',empty('검색어와 일치하는 즐겨찾기가 없어요.'));
    return;
  }
  const term = $('#workspaceTaskQuery').value.trim().toLowerCase();
  const mine = $('#workspaceTaskScope').value === 'mine';
  const state = $('#taskState'), owner = $('#taskOwner'), kpi = $('#taskKpi').value;
  if (mine) {
    const actor = workspaceActor();
    if (![...owner.options].some(o => o.value === '=' + actor)) owner.add(new Option(actor, '=' + actor));
    owner.value = '=' + actor;
  } else if (owner.disabled) {
    owner.value = '';
  }
  owner.disabled = mine;
  taskView = Object.fromEntries(taskFilterIds.map(id => [id,$('#' + id).value]));
  const rows = workspaceTasks.filter(task => (!mine || myTask(task)) &&
    (!state.value || task.status === state.value) && (!owner.value || owner.value === '=' + (task.assignee || '')) &&
    (!kpi || kpi === '=' + (task.kpi_no || '')) &&
    [task.title, task.area, task.assignee, task.kpi_title, task.kpi_no,
    task.kpi_no && '#' + task.kpi_no].some(value => String(value || '').toLowerCase().includes(term)));
  sortTasks(rows, $('#taskSort').value);
  panel.innerHTML = '<h2>업무 목록 · ' + rows.length + '건 <small>전체 ' + workspaceTasks.length + '건</small></h2>' +
    (rows.length ? '' :
      empty(workspaceTasks.length ? '조건에 맞는 업무가 없어요. 검색어나 필터를 변경해 보세요.' : '등록된 업무가 없어요.'));
  if(rows.length) appendPages(panel,rows,taskTable);
}

function taskTable(rows) {
  return '<div class="scroll"><table class="tasks ' + (db.dense ? 'tight' : '') +
      '"><thead><tr><th>업무명</th><th>기준 조건</th><th>소속 KPI · 영역</th><th>시작일 / 예상 종료일</th><th>담당자</th><th>상태</th></tr></thead><tbody>' +
      rows.map(task => '<tr><td><div class="taskWithStar">' + favoriteButton(task) + B(esc(task.title), 'openWorkspaceTask(' + Number(task.id) + ')', 'name') +
        '</div></td><td class="mono muted">' + esc(conditionValues(task).join(' · ') || '—') + '</td><td>' + (task.kpi_title ? B('#' + esc(task.kpi_no),'openManagedKpi(' + JSON.stringify(task.kpi_no) + ')','link mono') + ' <small>' + esc(task.kpi_title + ' · ' + (task.area || '—')) + '</small>' : '<small>KPI 미연결 · ' + esc(task.area || '—') + '</small>') +
        '</td><td class="mono dateCell">' + esc(task.start_on || '미정') + '<br>' + esc(task.expected_end_on || '미정') + '</td><td>' + esc(task.assignee || '미지정') + '</td><td>' + taskStateLabel(task.status) + '</td></tr>').join('') + '</tbody></table></div>';
}

function favoriteList(rows) {
  return '<div class="panel flush lines">' + rows.map(task => {
    const values=conditionValues(task);
    return '<article class="line">' + favoriteButton(task) + '<div class="grow stack slim"><div class="row">' + chip('TASK-' + task.id,'mono blue') + chip(task.area) + taskStateLabel(task.status) +
      B(esc(task.title),'openWorkspaceTask(' + Number(task.id) + ')','name') + '</div><small>소속: ' + esc(task.kpi_no ? '#' + task.kpi_no + ' · ' + task.kpi_title : 'KPI 미연결') + ' · 담당: ' + esc(task.assignee || '미지정') + ' · 누적 활동 ' + Number(task.activities) + '건' +
      (values.length ? ' · 조건: <span class="mono">' + esc(values.join(' · ')) + '</span>' : '') + '</small></div><time>' + esc(task.expected_end_on ? '~ ' + task.expected_end_on : '종료 미정') + '</time>' +
      B('업무 상세 ' + ic('arrow'),'openWorkspaceTask(' + Number(task.id) + ')','btn compact') + '</article>';
  }).join('') + '</div>';
}

function favoriteButton(task){
  const label=task.favorite ? '즐겨찾기 해제' : '즐겨찾기 추가';
  return '<button class="favoriteToggle" aria-label="'+esc(task.title+' '+label)+'" title="'+label+
    '" aria-pressed="'+Boolean(task.favorite)+'" onclick="toggleFavorite(this,'+Number(task.id)+')">'+ic('star')+'</button>';
}

async function toggleFavorite(button,id){
  const task=workspaceTasks.find(item=>item.id===id);
  if(!task || button.disabled) return;
  button.disabled=true;
  try {
    const response=await workspaceApi.favorite(id,!task.favorite);
    const data=await response.json();
    if(!response.ok) throw Error(data.error);
    if(!button.isConnected) return;
    task.favorite=data.favorite;
    if(page===5) showWorkspaceTasks();
    else {
      const cell=button.parentElement;
      button.outerHTML=favoriteButton(task);
      cell.querySelector('button').focus({preventScroll:true});
    }
    msg(data.favorite ? '즐겨찾기에 추가했어요.' : '즐겨찾기에서 해제했어요.');
  } catch(error){
    button.disabled=false;
    msg(error.message || '즐겨찾기를 변경하지 못했어요.');
  }
}

function openWorkspaceTask(id) {
  openTaskPage(id);
}
