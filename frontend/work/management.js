function managementForm(fields, action, back) {
  return ['<form id="managementForm" onsubmit="' + esc(action) + '">' + fields + '</form>',
    B('돌아가기', 'if(!publishing)' + back, 'btn') +
    '<button form="managementForm" type="submit" class="pri">저장</button>'];
}

function formField(label, name, value = '', options = {}) {
  const max = options.max || (options.multiline ? 4000 : 200);
  const required = options.required ? ' required' : '';
  return '<label class="sp">' + label + (options.multiline ?
    '<textarea aria-label="' + esc(label) + '" name="' + name + '" rows="3" maxlength="' + max + '"' + required + '>' + esc(value) + '</textarea>' :
    '<input aria-label="' + esc(label) + '" name="' + name + '" type="' + (options.type || 'text') + '" maxlength="' + max + '" value="' + esc(value) + '"' + required + '>') +
    '</label>';
}

async function postManagement(event, endpoint, extra, refresh) {
  event.preventDefault();
  if (publishing) return;
  const button = dlg.querySelector('[form="managementForm"]');
  const data = workFormData(event.currentTarget);
  publishing = true;
  button.disabled = true;
  try {
    const response = await workspaceApi.manage(endpoint, {...data, ...extra, actor:workspaceActor()});
    if (!response.ok) {
      $('#err').textContent = (await response.json()).error || '저장하지 못했어요.';
      return;
    }
    await refresh();
    msg('변경사항을 저장했어요.');
  } catch {
    $('#err').textContent = '저장 결과를 확인하지 못했어요. 연결을 확인하세요.';
  } finally {
    publishing = false;
    button.disabled = false;
  }
}

let managedTask;
async function openManagedTask(task, back = '') {
  managedTask = task;
  managedTaskBack = back;
  const context = [task.area, task.kpi_no && '#' + task.kpi_no + (task.kpi_title ? ' · ' + task.kpi_title : '')].filter(Boolean).join(' / ');
  const overview = '<p class="sp">'+scheduleText(task)+'</p>'+defaultSummary(task) + '<p class="muted">' + esc(context) + '</p><div class="box"><p>상태 · ' + esc(task.status) +
    '</p><p>담당자 · ' + esc(task.assignee || '미지정') + '</p><small>다음 계획</small><p class="note">' +
    esc(task.next_plan || '미등록') + '</p>' +
    (task.completion ? '<small>완료 결과</small><p class="note">' + esc(task.completion) + '</p>' : '') + '</div>';
  const actions = deleteAction('task',task) + (back ? B('KPI 상세', back, 'btn') : '') +
    B('업무 변경 이력', 'openManagementHistory("task",' + task.id + ')', 'btn') +
    (task.closed_on || task.can_edit === false ? '' : B(task.status === '완료' ? '업무 재개' : '업무 정보 수정', 'editManagedTask()', 'pri'));
  return openKpiTaskRecords(task.id, task.title, overview, actions);
}

function editManagedTask() {
  const task = managedTask;
  if (!task) return;
  const reopening = task.status === '완료';
  const fields = (reopening ? '<p>상태 · 진행 중으로 재개</p>' :
    '<label class="sp">상태<select aria-label="상태" name="status">' + taskStatusOrder.map(status =>
      '<option' + (status === task.status ? ' selected' : '') + '>' + status + '</option>').join('') + '</select></label>') +
    formField('담당자','assignee',task.assignee,{max:80}) +
    formField('다음 계획','next_plan',task.next_plan,{multiline:true}) + scheduleFields(task) +
    (reopening ? '' : defaultForm(task.defaults,task.inherited || {}) + formField('완료 결과 요약','completion',task.completion,{multiline:true})) +
    formField(reopening ? '재개 사유' : '상태 변경 사유','reason','',{max:1000,multiline:true,required:reopening});
  const [form, actions] = managementForm(fields,'saveManagedTask(event)','openManagedTask(managedTask,managedTaskBack)');
  modal(reopening ? '업무 재개' : '업무 정보 수정',form,actions);
}

function saveManagedTask(event) {
  const id = managedTask.id;
  const extra = managedTask.status === '완료' ? {id, status:'진행 중'} : {id};
  return postManagement(event,'task-management',extra,async () => {
    if (page === 3 || page === 5) await loadWorkspaceTasks();
    else if (page === 0) await loadHome();
    else if (page === 2) await loadKpis();
    const tasks = await workspaceApi.tasks();
    await openManagedTask(tasks.find(task => task.id === id), managedTaskBack);
  });
}

async function openManagementHistory(kind, id) {
  modal(kind === 'task' ? '업무 변경 이력' : 'KPI 변경 이력',
    '<section id="managementHistory" aria-live="polite">이력을 불러오는 중…</section>',
    B('상세로 돌아가기', kind === 'task' ? 'openManagedTask(managedTask,managedTaskBack)' : 'openManagedKpi(managedKpiNo)', 'btn'));
  const panel = $('#managementHistory');
  try {
    const rows = await workspaceApi.changes(kind, id);
    const fields = {status:'상태',assignee:'담당자',next_plan:'다음 계획',completion:'완료 결과',
      reason:'사유',title:'제목',description:'설명',closed_on:'종료일',closure_summary:'결과 요약',
      start_on:'업무 시작일',expected_end_on:'예상 종료일',due_on:'목표 기한',priority:'우선순위',defaults:'기본 조건'};
    panel.innerHTML = rows.map(row => '<article class="box"><h3>' + esc(row.action) +
      '</h3><small>' + esc(row.actor + ' · ' + row.created_at + ' UTC') + '</small>' +
      Object.entries(row.detail).filter(([key,value])=>value || ['start_on','expected_end_on'].includes(key) || (kind === 'kpi' && ['assignee','due_on'].includes(key))).map(([key,value]) =>
        '<p class="note">' + esc(fields[key] + ' · ' + (key==='defaults' ? (Object.entries(value).map(pair=>pair.join(' ')).join(', ') || '없음') : value || '미지정')) + '</p>').join('') + '</article>').join('') ||
      empty('기록된 변경 이력이 없어요.');
  } catch {
    panel.textContent = '변경 이력을 불러오지 못했어요.';
  }
}
