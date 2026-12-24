// Registration pages. A KPI can be saved together with its first tasks.
let createKpiNo = '';

let kpiDrafts = window.dfSession?.kpiDrafts || [];
let editingKpiDraft;
function openKpiForm(id) {
  editingKpiDraft = kpiDrafts.find(item=>item.id===id);
  go(12);
  if (editingKpiDraft) {
    const {fields,tasks,files} = editingKpiDraft.row;
    drawFiles($('#createForm .fileField'),files || []);
    const form = $('#createForm');
    for (const input of form.querySelectorAll('[name]')) input.value = fields[input.name] ?? input.value;
    $('#firstTasks').innerHTML = tasks.map(firstTaskRow).join('');
    form.querySelectorAll('.firstTask').forEach((row,i)=>{
      for (const input of row.querySelectorAll('[data-first]')) input.value = tasks[i][input.dataset.first] || '';
    });
  }
}

let generalTask = false;
function openKpiTaskForm(no = '', general = false) {
  generalTask = general;
  createKpiNo = no;
  go(13);
}

function createPage(name, sub, form, side, label) {
  return '<div class="stack slim">' + crumbs([['KPI 관리','go(2)'],[name]]) + title(name,sub,'','rule') + '</div>' +
    '<form id="createForm" class="split" onsubmit="saveCreateForm(event)"><div class="stack">' + form + '</div><div class="stack">' + side + '<section class="panel stack tightStack"><h2>' +
      (page===12 ? 'Input Sheet · 기준 자료' : '근거 자료') + '</h2>' +
      (page===12 ? formField('NAS 경로 또는 링크','input_path','',{max:2000}) : '') + fileField() + '</section></div></form>' +
    '<datalist id="ownerOptions"></datalist><datalist id="areaOptions"></datalist>' +
    '<div class="editorBar"><p id="createError" class="danger" role="alert"></p><div class="row">' + B('취소',"go(2)",'btn') +
    (page===12 ? B('임시 저장','saveKpiDraft(this)','btn') : '') +
    '<button type="submit" form="createForm" class="pri">' + ic('check') + label + '</button></div></div>';
}

function createSection(number, name, hint, body) {
  return '<section class="panel flush"><div class="panelHead"><h2><span class="mono blue">' + number + '</span> ' + name + '</h2><small>' + hint +
    '</small></div><div class="pad stack tightStack">' + body + '</div></section>';
}

function kpiCreate() {
  if (readOnly) return title('새 KPI 과제 등록') + empty('조회자는 KPI를 등록할 수 없어요.');
  const area = account && account.area !== '*' ? account.area : filterArea;
  return createPage('새 KPI 과제 등록','공정 조건과 목표를 등록하면 하위 업무와 새 Daily가 기본값으로 이어받습니다.',
    createSection('01','기본 정보','필수 항목은 * 로 표시',
      '<div class="formGrid">' + formField('KPI 번호','no','',{max:40,required:true,hint:'예: 14'}) + formField('업무 영역','area',area,{max:100,required:true,list:'areaOptions'}) + '</div>' +
      '<div class="formGrid">'+formField('등록 분기 (같은 번호 재사용 시)','quarter','',{max:6,hint:'예: 2026Q4'})+
      '<label>초기 상태<select name="initial_status"><option>진행 중</option><option>미착수</option></select></label></div>'+
      '<small>분기를 입력하면 번호 뒤에 @분기를 붙여 기존 이력과 구분합니다.</small>'+
      '<div class="row">' + B('중복 확인','checkKpiNumber()','btn compact') + '<span id="numberResult" role="status"></span></div>' +
      formField('KPI 제목','title','',{required:true}) + formField('요청 배경 및 과제 목표','description','',{multiline:true,hint:'무엇을 왜 개선하는지, 종료를 판단할 기준을 적어 주세요.'})) +
    createSection('02','공정 및 장비 조건','하위 업무의 기본값',defaultForm()) +
    createSection('03','초기 하위 업무','선택 사항',
      '<div id="firstTasks" class="stack slim">' + firstTaskRow() + '</div><div>' + B(ic('plus') + '업무 행 추가','addFirstTask()','btn compact') + '</div>'),
    createSection('04','담당자 및 일정','비워 두면 등록자가 담당',kpiPlanFields() + memberPicker('초기 업무의 공동 참여자')) +
    '<p class="notice quiet">' + ic('info') + '초기 업무마다 담당자와 상태를 선택할 수 있어요.</p>','KPI 등록');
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
  const query = page === 13 && !generalTask ? {kpi:createKpiNo} : {area};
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
    '<input data-first="assignee" aria-label="초기 업무 담당자" list="ownerOptions" maxlength="80" placeholder="담당자">' +
    '<select data-first="status" aria-label="초기 업무 상태"><option>미착수</option><option>진행 중</option></select>' +
    I('x',"this.closest('.firstTask').remove()",'이 업무 행 삭제') + '</div>';
}

function addFirstTask() {
  $('#firstTasks').insertAdjacentHTML('beforeend',firstTaskRow());
  $('#firstTasks').lastElementChild.querySelector('input').focus();
}

function taskCreate() {
  if (readOnly) return title('하위 업무 신규 생성') + empty('조회자는 업무를 등록할 수 없어요.');
  const generalArea = account.area==='*' ? filterArea : account.area;
  return createPage(generalTask?'일반 업무 등록':'하위 업무 신규 생성',generalTask?'KPI 없이 업무를 만들고 Daily에 기록합니다.':'KPI를 선택하면 기본 공정 조건을 이어받습니다. 이 업무에만 다른 값은 직접 입력하세요.',
    createSection('01',generalTask?'일반 업무':'소속 KPI와 업무','필수 항목은 * 로 표시',
      (generalTask ? formField('업무 영역','area',generalArea,{required:true,list:'areaOptions',max:100})+
        '<label>분류<select name="category"><option>회의</option><option>기술지원</option><option>인프라</option><option>기타</option></select></label>' :
      '<label>소속 KPI <span class="danger">*</span><select name="kpi_no" aria-label="소속 KPI" required onchange="createKpiNo=this.value;showInheritedDefaults();loadMembers()"><option value="">불러오는 중…</option></select></label>') +
      formField('업무명','title','',{required:true}) + formField('업무 목적','purpose','',{multiline:true}) + formField('다음 계획','next_plan','',{multiline:true,hint:'처음 실행할 작업을 적어 주세요.'})) +
    createSection('02','공정 및 장비 조건',generalTask?'선택 사항':'빈칸은 KPI 조건을 따름','<div id="inheritedDefaults">' + defaultForm({},generalTask?null:{}) + '</div>'),
    createSection('03','담당자 및 일정','선택 사항',
      '<label>초기 상태<select name="status" aria-label="초기 상태"><option>미착수</option><option>진행 중</option><option>대기</option></select></label>' +
      formField('대기 사유','reason','',{max:1000,hint:'대기 상태로 시작할 때 필수'}) +
      formField('담당자','assignee',workspaceActor(),{max:80,list:'ownerOptions'}) + scheduleFields() + memberPicker('공동 참여자')) +
    '<div id="parentInfo"></div><p class="notice quiet">' + ic('info') + '등록한 사람은 자동으로 이 업무의 참여자가 됩니다.</p>','업무 등록');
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
    if (!select && page===13) {
      form.elements.area.onchange=loadMembers;
      return loadMembers();
    }
    if (!select) {
      form.elements.quarter.oninput = form.elements.no.oninput = ()=>$('#numberResult').replaceChildren();
      form.elements.area.onchange = loadMembers;
      await loadMembers();
      if (editingKpiDraft && form.isConnected) {
        for (const box of form.querySelectorAll('[data-member-id]')) box.checked = editingKpiDraft.row.members.includes(+box.dataset.memberId);
      }
      return;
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
  const kpi = managedKpis.find(kpi => kpi.no === createKpiNo);
  const parent = kpi?.defaults || {};
  $('#parentInfo').innerHTML = kpi ? '<div class="panel stack"><h2>'+esc(kpi.title)+'</h2><small>하위 업무 '+
    kpi.tasks.length+'건 · 완료 '+kpiProgress(kpi).done+'건 · 목표 기한 '+esc(kpi.due_on || '미정')+'</small>'+
    B('상위 KPI 상세 보기','openManagedKpi('+JSON.stringify(kpi.no)+')','link')+'</div>' : '';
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
  if (publishing || ($('#createForm input[type=file]:disabled'))) return msg('저장 작업이 끝날 때까지 기다려 주세요.');
  const form = event.currentTarget;
  const button = $('.editorBar [type=submit]');
  const isTask = page === 13;
  const {status,assignee,next_plan,...data} = workFormData(form);
  data.files = form.querySelector('.fileField').uploads || [];
  publishing = true;
  button.disabled = true;
  $('#createError').textContent = '';
  try {
    if (isTask) {
      if (generalTask) data.title = '['+data.category+'] '+data.title.trim();
      await saveNewTask({...data,general:generalTask,status,assignee,next_plan});
    }
    else await saveNewKpi({...data,assignee},form);
  } catch (error) {
    if ($('#createError')) $('#createError').textContent = error.known ? error.message : '저장 결과를 확인하지 못했어요. KPI 목록에서 등록 여부를 확인하세요.';
  } finally {
    publishing = false;
    button.disabled = false;
  }
}

async function saveNewTask(data) {
  const task = await createEntry(true,{...data,members:chosenMembers()});
  dailyTaskGroups = [];
  openTaskPage(task.id);
  msg('업무를 등록했어요.');
}

async function saveNewKpi(data, form) {
  const saved = editingKpiDraft;
  const first_tasks = firstTaskValues(form).filter(t=>t.title.trim() || t.assignee.trim() || t.start_on || t.expected_end_on);
  const project = await createEntry(false,{...data,first_tasks,members:chosenMembers(),
    draft_id:saved?.id,draft_version:saved?.version});
  if (saved) kpiDrafts = kpiDrafts.filter(d=>d.id!==saved.id);
  dailyTaskGroups = [];
  if (form.isConnected) openManagedKpi(project.no);
  msg('KPI를 등록했어요.');
}

function firstTaskValues(form) {
  return [...form.querySelectorAll('.firstTask')].map(task=>
    Object.fromEntries([...task.querySelectorAll('[data-first]')].map(input=>[input.dataset.first,input.value])));
}

async function checkKpiNumber() {
  const result = $('#numberResult');
  const input = $('#createForm').elements.no;
  const value = input.value;
  try {
    const quarter = input.form.elements.quarter.value;
    const {no,exists} = await workspaceApi.checkNumber(value,quarter);
    if (input.form?.elements.quarter.value!==quarter) return;
    if (!result.isConnected || input.value!==value) return;
    result.textContent = !no ? 'KPI 번호와 분기 형식을 확인하세요.' : exists ? '이미 등록된 번호입니다.' : '열람 범위에 같은 번호가 없습니다.';
    if (exists && managedKpis.some(k=>k.no===no)) result.insertAdjacentHTML('beforeend',
      B('과제 보기','openManagedKpi('+JSON.stringify(no)+')','link'));
  } catch { result.textContent = '번호 확인에 실패했어요.'; }
}

async function saveKpiDraft(button) {
  if (publishing || $('#createForm input[type=file]:disabled')) return msg('등록 중인 과제는 저장할 수 없어요.');
  const form = $('#createForm');
  const row = {
    files:form.querySelector('.fileField').uploads || [],
    fields:Object.fromEntries(new FormData(form)), members:chosenMembers(),
    tasks:firstTaskValues(form)
  };
  publishing = true;
  button.disabled = true;
  try {
    const item = await workspaceApi.personal({kind:'draft',id:editingKpiDraft?.id || uid(),version:editingKpiDraft?.version || 0,row});
    kpiDrafts = [item,...kpiDrafts.filter(d=>d.id!==item.id)];
    if (form.isConnected) editingKpiDraft = item;
    if (page===6) render();
    else nav();
    msg('KPI 초안을 임시 저장했어요.');
  } catch (err) { msg(err.message); }
  finally { publishing = false; button.disabled = false; }
}

async function removeKpiDraft(item) {
  await workspaceApi.personal({kind:'draft',id:item.id,version:item.version,row:null});
  kpiDrafts = kpiDrafts.filter(d=>d.id!==item.id);
}

async function discardKpiDraft(id) {
  if (!confirm('KPI 등록 초안을 삭제할까요?')) return;
  try {
    await removeKpiDraft(kpiDrafts.find(d=>d.id===id));
    if (page===6) render();
  } catch (err) { msg(err.message); }
}
