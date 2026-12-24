// Registration pages. A KPI can be saved together with its first tasks.
let createKpiNo = '';
let createdKpi = '';

function openKpiForm() {
  createdKpi = '';
  go(12);
}

function openKpiTaskForm(no = '') {
  createKpiNo = no;
  go(13);
}

function createPage(name, sub, form, side, label) {
  return '<div class="stack slim">' + crumbs([['KPI 관리','go(2)'],[name]]) + title(name,sub,'','rule') + '</div>' +
    '<form id="createForm" class="split" onsubmit="saveCreateForm(event)"><div class="stack">' + form + '</div><div class="stack">' + side + '</div></form>' +
    '<datalist id="ownerOptions"></datalist><datalist id="areaOptions"></datalist>' +
    '<div class="editorBar"><p id="createError" class="danger" role="alert"></p><div class="row">' + B('취소',"go(2)",'btn') +
    '<button type="submit" form="createForm" class="pri">' + ic('check') + label + '</button></div></div>';
}

function createSection(number, name, hint, body) {
  return '<section class="panel flush"><div class="panelHead"><h2><span class="mono blue">' + number + '</span> ' + name + '</h2><small>' + hint +
    '</small></div><div class="pad stack tightStack">' + body + '</div></section>';
}

function kpiCreate() {
  if (readOnly) return title('새 KPI 과제 등록') + empty('조회자는 KPI를 등록할 수 없어요.');
  const area = account && account.area !== '*' ? account.area : '';
  return createPage('새 KPI 과제 등록','공정 조건과 목표를 등록하면 하위 업무와 새 Daily가 기본값으로 이어받습니다.',
    createSection('01','기본 정보','필수 항목은 * 로 표시',
      '<div class="formGrid">' + formField('KPI 번호','no','',{max:40,required:true,hint:'예: 14'}) + formField('업무 영역','area',area,{max:100,required:true,list:'areaOptions'}) + '</div>' +
      formField('KPI 제목','title','',{required:true}) + formField('요청 배경 및 과제 목표','description','',{multiline:true,hint:'무엇을 왜 개선하는지, 종료를 판단할 기준을 적어 주세요.'})) +
    createSection('02','공정 및 장비 조건','하위 업무의 기본값',defaultForm()) +
    createSection('03','초기 하위 업무','선택 사항',
      '<div id="firstTasks" class="stack slim">' + firstTaskRow() + '</div><div>' + B(ic('plus') + '업무 행 추가','addFirstTask()','btn compact') + '</div>'),
    createSection('04','담당자 및 일정','비워 두면 등록자가 담당',kpiPlanFields() + memberPicker('초기 업무의 공동 참여자')) +
    '<p class="notice quiet">' + ic('info') + '초기 업무는 미착수 상태로 등록됩니다. 담당자와 다음 계획은 업무 상세에서 정할 수 있어요.</p>','KPI 등록');
}

function memberPicker(label) {
  return '<fieldset class="memberPicker"><legend>' + label + '</legend><small>선택한 사람은 업무를 함께 수정하고 기록할 수 있습니다. 등록한 뒤에는 관리자가 바꿉니다.</small>' +
    '<div id="memberOptions" class="row"><small>' + (page === 13 ? '소속 KPI를 먼저 선택하세요.' : '업무 영역을 먼저 입력하세요.') + '</small></div></fieldset>';
}

const chosenMembers = () => [...main.querySelectorAll('[data-member-id]:checked')].map(box => Number(box.dataset.memberId));

// The area decides who can join. Keep people who are still available after a change.
let memberRequest = 0;
async function loadMembers() {
  const panel = $('#memberOptions');
  const area = $('#createForm').elements.area?.value.trim();
  const query = page === 13 ? {kpi:createKpiNo} : {area};
  const request = ++memberRequest;
  if (!Object.values(query)[0]) return;
  const kept = new Set(chosenMembers());
  try {
    const people = await workspaceApi.people(query);
    if (request !== memberRequest || !panel.isConnected) return;
    panel.innerHTML = people.map(person => '<label class="checkLabel"><input type="checkbox" data-member-id="' + Number(person.id) + '"' +
      (kept.has(person.id) ? ' checked' : '') + '>' + esc(person.name) + '</label>').join('') || '<small>이 영역에 추가할 수 있는 작성자가 없어요.</small>';
  } catch {
    if (request === memberRequest && panel.isConnected) panel.innerHTML = '<small>참여자 목록을 불러오지 못했어요.</small>';
  }
}

function firstTaskRow() {
  return '<div class="firstTask"><input data-first="title" aria-label="초기 업무명" maxlength="200" placeholder="업무명">' +
    '<input data-first="start_on" type="date" aria-label="초기 업무 시작일"><input data-first="expected_end_on" type="date" aria-label="초기 업무 예상 종료일">' +
    I('x',"this.closest('.firstTask').remove()",'이 업무 행 삭제') + '</div>';
}

function addFirstTask() {
  $('#firstTasks').insertAdjacentHTML('beforeend',firstTaskRow());
  $('#firstTasks').lastElementChild.querySelector('input').focus();
}

function taskCreate() {
  if (readOnly) return title('하위 업무 신규 생성') + empty('조회자는 업무를 등록할 수 없어요.');
  return createPage('하위 업무 신규 생성','KPI를 선택하면 기본 공정 조건을 이어받습니다. 이 업무에만 다른 값은 직접 입력하세요.',
    createSection('01','소속 KPI와 업무','필수 항목은 * 로 표시',
      '<label>소속 KPI <span class="danger">*</span><select name="kpi_no" aria-label="소속 KPI" required onchange="createKpiNo=this.value;showInheritedDefaults();loadMembers()"><option value="">불러오는 중…</option></select></label>' +
      formField('업무명','title','',{required:true}) + formField('다음 계획','next_plan','',{multiline:true,hint:'처음 실행할 작업을 적어 주세요.'})) +
    createSection('02','공정 및 장비 조건','빈칸은 KPI 조건을 따름','<div id="inheritedDefaults">' + defaultForm({},{}) + '</div>'),
    createSection('03','담당자 및 일정','선택 사항',
      '<label>초기 상태<select name="status" aria-label="초기 상태"><option>미착수</option><option>진행 중</option></select></label>' +
      formField('담당자','assignee',workspaceActor(),{max:80,list:'ownerOptions'}) + scheduleFields() + memberPicker('공동 참여자')) +
    '<p class="notice quiet">' + ic('info') + '등록한 사람은 자동으로 이 업무의 참여자가 됩니다.</p>','업무 등록');
}

async function loadCreateOptions() {
  const form = $('#createForm');
  if (!form) return;
  try {
    const [rows,tasks] = await Promise.all([workspaceApi.kpis(),workspaceApi.tasks()]);
    if (form !== $('#createForm')) return;
    managedKpis = rows.sort((a,b) => taskCollator.compare(a.no,b.no));
    workspaceTasks = tasks;
    const options = values => [...new Set(values.filter(Boolean))].map(value => '<option value="' + esc(value) + '">').join('');
    $('#ownerOptions').innerHTML = options([...rows.map(row => row.assignee),...tasks.map(task => task.assignee)]);
    $('#areaOptions').innerHTML = options(rows.map(row => row.area));
    const select = form.querySelector('[name=kpi_no]');
    if (!select) {
      form.elements.area.onchange = loadMembers;
      return loadMembers();
    }
    select.innerHTML = '<option value="">KPI를 선택하세요</option>' + managedKpis.filter(kpi => !kpi.closed_on).map(kpi =>
      '<option value="' + esc(kpi.no) + '">#' + esc(kpi.no + ' · ' + kpi.title) + '</option>').join('');
    select.value = createKpiNo;
    if (createKpiNo) {
      showInheritedDefaults();
      loadMembers();
    }
  } catch {
    $('#createError').textContent = 'KPI 목록을 불러오지 못했어요. 화면을 다시 열어 주세요.';
  }
}

// Change only the placeholders so values already typed stay in place.
function showInheritedDefaults() {
  const parent = managedKpis.find(kpi => kpi.no === createKpiNo)?.defaults || {};
  for (const key of defaultFields) $('[name="default_' + key + '"]').placeholder = parent[key] ? 'KPI · ' + parent[key] : '선택 입력';
}

async function createEntry(isTask, data) {
  const response = await workspaceApi.create(isTask,data);
  const result = await response.json();
  if (!response.ok) throw Object.assign(Error(result.error || '저장하지 못했어요.'),{known:true});
  return result;
}

async function saveCreateForm(event) {
  event.preventDefault();
  if (publishing) return;
  const form = event.currentTarget;
  const button = $('.editorBar [type=submit]');
  const isTask = page === 13;
  const {status,assignee,next_plan,...data} = workFormData(form);
  publishing = true;
  button.disabled = true;
  $('#createError').textContent = '';
  try {
    if (isTask) await saveNewTask(data,{status,assignee:assignee.trim(),next_plan:next_plan.trim()});
    else await saveNewKpi({...data,assignee},form);
  } catch (error) {
    if ($('#createError')) $('#createError').textContent = error.known ? error.message : '저장 결과를 확인하지 못했어요. KPI 목록에서 등록 여부를 확인하세요.';
  } finally {
    publishing = false;
    button.disabled = false;
  }
}

async function saveNewTask(data, details) {
  const task = await createEntry(true,{...data,members:chosenMembers()});
  let note = '업무를 등록했어요.';
  if (details.status !== '미착수' || details.assignee || details.next_plan) {
    const response = await workspaceApi.manage('task-management',{id:task.id,...details,completion:'',reason:'',actor:workspaceActor()}).catch(() => null);
    if (!response?.ok) note = '업무는 등록했지만 담당자와 다음 계획을 저장하지 못했어요. 업무 정보 수정에서 다시 입력하세요.';
  }
  dailyTaskGroups = [];
  openTaskPage(task.id);
  msg(note);
}

// Saved task rows leave the form, so a retry posts only what is left.
async function saveNewKpi(data, form) {
  if (!createdKpi) {
    createdKpi = (await createEntry(false,data)).no;
    for (const input of form.querySelectorAll('input:not([data-first]),select,textarea')) input.disabled = true;
  }
  for (const row of [...form.querySelectorAll('.firstTask')]) {
    const task = Object.fromEntries([...row.querySelectorAll('input')].map(input => [input.dataset.first,input.value]));
    if (!task.title.trim()) continue;
    try {
      await createEntry(true,{...task,kpi_no:createdKpi,members:chosenMembers()});
      row.remove();
    } catch (error) {
      if (!error.known) throw error;
      throw Object.assign(Error('KPI #' + createdKpi + '는 등록했습니다. 업무 ‘' + task.title.trim() + '’ · ' + error.message),{known:true});
    }
  }
  dailyTaskGroups = [];
  openManagedKpi(createdKpi);
  msg('KPI를 등록했어요.');
}
