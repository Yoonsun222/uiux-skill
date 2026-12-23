const foldedKpis = new Set();
function toggleKpi(index) {
  if (foldedKpis.has(index)) foldedKpis.delete(index);
  else foldedKpis.add(index);
  render();
  document.getElementById('kpi-toggle-' + index).focus();
}
let managedKpis = [];
let managedKpiNo;
let managedTaskBack = '';
function kpiPlanFields(kpi = {}) {
  return formField('KPI 담당자','assignee',kpi.assignee || '',{max:100}) +
    formField('목표 기한','due_on',kpi.due_on || '',{type:'date'}) +
    '<label class="sp">우선순위<select name="priority">' +
    ['높음','보통','낮음'].map(level => '<option' + (level === (kpi.priority || '보통') ? ' selected' : '') +
      '>' + level + '</option>').join('') + '</select></label>';
}

function kpiPlanSummary(kpi) {
  const count = kpi.tasks.length;
  const done = kpi.tasks.filter(task => task.status === '완료').length;
  const due = kpi.due_on;
  const now = localWorkDate();
  const warning = !kpi.closed_on && due && due <= now ? (due === now ? '오늘 마감' : '기한 지남') : '';
  const percent = count ? Math.floor(done * 100 / count) : 0;
  return '<div class="kpiPlan"><span>담당자 · ' + esc(kpi.assignee || '미지정') +
    '</span><span class="' + (kpi.priority === '높음' ? 'urgent' : '') + '">우선순위 · ' + esc(kpi.priority || '보통') +
    '</span><span>목표 기한 · ' + esc(due || '미지정') + '</span>' +
    (warning ? '<span class="urgent">' + warning + '</span>' : '') + '</div>' +
    (count ? '<div class="kpiProgress"><strong>업무 완료율 ' + percent + '%</strong>' +
      '<progress aria-label="업무 완료율" value="' + done + '" max="' + count + '"></progress>' +
      '<span>' + done + ' / ' + count + '건 완료</span></div>' : '<small>업무 완료율 산정 전</small>');
}

async function loadKpis() {
  const panel = $('#kpiRegistry');
  if (!panel) return;
  panel.textContent = 'KPI를 불러오는 중…';
  try {
    const rows = await workspaceApi.kpis();
    rows.sort((a,b) => taskCollator.compare(a.no,b.no));
    if (panel !== $('#kpiRegistry')) return;
    managedKpis = rows;
    renderKpiRows();
  } catch {
    panel.innerHTML = empty('KPI 목록을 불러오지 못했어요.') + B('다시 불러오기', 'loadKpis()', 'btn sp');
  }
}

function renderKpiRows() {
    const panel = $('#kpiRegistry');
    const rows = managedKpis;
    for(const kpi of rows) sortTasks(kpi.tasks,$('#kpiTaskSort').value);
    panel.innerHTML = '<h2>KPI 목록 · ' + rows.length + '건</h2>';
    appendPages(panel, rows, visible=>visible.map(row => {
        const label = '#' + row.no + ' · ' + row.title;
        const tasks = row.tasks.map(task => '<li><div class="between"><span>' + esc(task.title) + '　' + taskStateLabel(task.status) + '<br><small>'+scheduleText(task)+'</small></span>' +
          B('기록 보기', 'openKpiTaskRecords(' + Number(task.id) + ',' + JSON.stringify(task.title) + ')', 'link',
            task.title + ' 기록 보기') + '</div></li>').join('');
        return '<article class="box kpiCard" aria-label="' + esc(label) + '"><div class="between"><h3>' + esc(label) +
          '</h3><div class="row">' + B('KPI 상세', 'openManagedKpi(' + JSON.stringify(row.no) + ')', 'btn') +
          (row.closed_on || readOnly ? '' : B('업무 추가', 'openKpiTaskForm(' + JSON.stringify(row.no) + ',' + JSON.stringify(label) + ')', 'btn')) +
          '</div></div><p class="muted">' + esc(row.area + ' · ' + (row.closed_on ? '종료' : '운영 중')) + '</p>' +
          kpiPlanSummary(row) + (tasks ? '<ul class="sp">' + tasks + '</ul>' : '<p class="muted sp">등록된 업무가 없어요.</p>') + '</article>';
      }).join('') ||
        empty('등록된 KPI가 없어요.'), 30);
}

function openManagedKpi(no) {
  const kpi = managedKpis.find(item => item.no === no);
  if (!kpi) return;
  managedKpiNo = no;
  const unfinished = kpi.tasks.filter(task => task.status !== '완료');
  const work = kpi.tasks.map(task => '<li><div class="between">' +
    B(esc(task.title), 'openTaskFromKpi(' + task.id + ')', 'link') +
    '<small>' + esc(task.status + ' · ' + (task.assignee || '미지정')) + '<br>'+scheduleText(task)+'</small></div></li>').join('');
  const context = '<p class="muted">' + esc(kpi.area + ' · ' + (kpi.closed_on ? '종료' : '운영 중')) + '</p>' +
    kpiPlanSummary(kpi) + defaultSummary(kpi) + (kpi.description ? '<p class="note">' + esc(kpi.description) + '</p>' : '') +
    (kpi.closed_on ? '<section class="box"><h3>종료 결과</h3><p>종료일 · ' + esc(kpi.closed_on) +
      '</p><p class="note">' + esc(kpi.closure_summary) + '</p></section>' : '') +
    '<h3 class="top">연결된 업무 · ' + kpi.tasks.length + '건</h3>' +
    (work ? '<ul class="sp">' + work + '</ul>' : empty('등록된 업무가 없어요.')) +
    (!kpi.closed_on && unfinished.length ? '<section class="box"><h3>미완료 업무 · ' + unfinished.length +
      '건</h3><ul>' + unfinished.map(task => '<li>' + esc(task.title) + '</li>').join('') + '</ul></section>' : '');
  const actions = deleteAction('kpi',kpi) + B('KPI 변경 이력', 'openManagementHistory("kpi",managedKpiNo)', 'btn') +
    (kpi.can_manage === false ? '' : kpi.closed_on ? B('KPI 재개','editManagedKpi("reopen")','pri') :
      B('KPI 정보 수정','editManagedKpi("edit")','btn') + B('KPI 종료','editManagedKpi("close")','pri'));
  modal('#' + esc(kpi.no) + ' · ' + esc(kpi.title), context, actions);
}

function openTaskFromKpi(id) {
  const kpi = managedKpis.find(item => item.no === managedKpiNo);
  const task = kpi?.tasks.find(row => row.id === id);
  if (task) return openManagedTask({...task, area:kpi.area, kpi_title:kpi.title, closed_on:kpi.closed_on}, 'openManagedKpi(managedKpiNo)');
}

function editManagedKpi(action) {
  const kpi = managedKpis.find(item => item.no === managedKpiNo);
  if (!kpi) return;
  const fields = action === 'edit' ?
    formField('KPI 제목','title',kpi.title,{required:true}) +
    kpiPlanFields(kpi) + defaultForm(kpi.defaults) + formField('KPI 설명','description',kpi.description,{multiline:true}) :
    action === 'close' ?
      formField('종료일','closed_on',localWorkDate(),{type:'date',required:true}) +
      formField('종료 결과 요약','closure_summary','',{multiline:true,required:true}) :
      formField('KPI 재개 사유','reason','',{multiline:true,max:1000,required:true});
  const [form, actions] = managementForm(fields,'saveManagedKpi(event,' + JSON.stringify(action) + ')','openManagedKpi(managedKpiNo)');
  modal({edit:'KPI 정보 수정',close:'KPI 종료',reopen:'KPI 재개'}[action],
    '<p class="muted">#' + esc(kpi.no) + ' · ' + esc(kpi.area) + '</p>' + form,actions);
}

function saveManagedKpi(event, action) {
  const no = managedKpiNo;
  return postManagement(event,'kpi-management',{no,action},async () => {
    await loadKpis();
    openManagedKpi(no);
  });
}

async function openKpiTaskRecords(taskId, title, overview = '', actions = '') {
  modal(esc(title), overview + '<section class="top" id="taskRecords" aria-live="polite">기록을 불러오는 중…</section>', actions);
  const panel = $('#taskRecords');
  await loadApproved(1,taskId);
  const records = approvedRows.filter(row => row.task_id === taskId);
  panel.innerHTML = approvedStatus ? empty(approvedStatus) :
    '<h3>Daily 기록 · ' + records.length + '건</h3>' +
    (records.map(approvedEntry).join('') || empty('아직 저장한 기록이 없어요.'));

}
function openKpiForm() {
  modal('KPI 추가',
    '<form id="newKpi" onsubmit="saveKpiEntry(event, false)">' +
      '<label class="top">KPI 번호<input name="no" maxlength="40" required></label>' +
      '<label class="sp">업무 영역<input name="area" maxlength="100" required></label>' +
      '<label class="sp">KPI 제목<input name="title" maxlength="200" required></label>' +
      kpiPlanFields() + defaultForm() +
    '</form>',
    B('취소', 'closeModal()', 'btn') + '<button type="submit" form="newKpi" class="pri">저장</button>');
}

function openKpiTaskForm(no, label) {
  modal('KPI 업무 추가',
    '<p class="muted">' + esc(label) + '</p><form id="newKpi" onsubmit="saveKpiEntry(event, true)">' +
    '<input type="hidden" name="kpi_no" value="' + esc(no) + '">' +
    '<label class="top">업무명<input name="title" maxlength="200" required></label>' + scheduleFields() + defaultForm({},managedKpis.find(k=>k.no===no)?.defaults || {}) + '</form>',
    B('취소', 'closeModal()', 'btn') + '<button type="submit" form="newKpi" class="pri">저장</button>');
}

async function saveKpiEntry(event, isTask) {
  event.preventDefault();
  if (publishing) return;
  const button = dlg.querySelector('[form="newKpi"]');
  const data = workFormData(event.currentTarget);
  const label = isTask ? '업무' : 'KPI';
  publishing = true;
  button.disabled = true;
  try {
    const response = await workspaceApi.create(isTask, data);
    const saved = await response.json();
    if (!response.ok) {
      $('#err').textContent = saved.error || label + ' 등록에 실패했어요.';
      return;
    }
    dlg.close();
    await loadKpis();
    msg(label + ' 등록을 완료했어요.');
  } catch {
    $('#err').textContent = label + ' 등록에 실패했어요. 연결을 확인하세요.';
  } finally {
    publishing = false;
    button.disabled = false;
  }
}

function kpi() {
  if (connectedWorkspace) {
    return title('KPI 관리', '', readOnly ? '' : B('휴지통','openWorkTrash()','btn') + B('KPI 추가', 'openKpiForm()', 'pri')) +
      '<label class="row top">KPI 내 업무 정렬<select id="kpiTaskSort" onchange="renderKpiRows()"><option value="registered">등록순</option>'+scheduleOptions()+'</select></label>'+
      '<section class="panel top" id="kpiRegistry" aria-live="polite"></section>';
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
