function managementForm(fields, action, label) {
  return ['<form id="managementForm" class="stack tightStack" onsubmit="' + esc(action) + '">' + fields + '</form>',
    B('취소', 'closeModal()', 'btn') +
    '<button form="managementForm" type="submit" class="pri">' + label + '</button>'];
}

function formField(label, name, value = '', options = {}) {
  const max = options.max || (options.multiline ? 4000 : 200);
  const required = options.required ? ' required' : '';
  const hint = options.hint ? ' placeholder="' + esc(options.hint) + '"' : '';
  return '<label>' + label + (options.required ? ' <span class="danger">*</span>' : '') + (options.multiline ?
    '<textarea aria-label="' + esc(label) + '" name="' + name + '" rows="3" maxlength="' + max + '"' + required + hint + '>' + esc(value) + '</textarea>' :
    '<input aria-label="' + esc(label) + '" name="' + name + '" type="' + (options.type || 'text') + '" maxlength="' + max + '" value="' + esc(value) + '"' +
      (options.list ? ' list="' + options.list + '"' : '') + required + hint + '>') +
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
    const response = await workspaceApi.manage(endpoint, {...data, ...extra, revision:Number(event.currentTarget.dataset.revision), actor:workspaceActor()});
    if (!response.ok) {
      $('#err').textContent = (await response.json()).error || '저장하지 못했어요.';
      return;
    }
    dlg.close();
    await refresh();
    msg('변경사항을 저장했어요.');
  } catch {
    $('#err').textContent = '저장 결과를 확인하지 못했어요. 연결을 확인하세요.';
  } finally {
    publishing = false;
    button.disabled = false;
  }
}

/* Task detail */
let managedTask;
let taskRows = null;
let taskRecordsView = 'timeline';

function openTaskPage(id) {
  managedTask = workspaceTasks.find(task => task.id === id) || {id, pending:true};
  taskRows = null;
  go(11);
}

async function loadTaskDetail() {
  const id = managedTask?.id;
  const request = ++approvedRequest;
  try {
    const [tasks,history] = await Promise.all([workspaceApi.tasks(),workspaceApi.historyPage({task:id})]);
    if (request !== approvedRequest || page !== 11 || managedTask?.id !== id) return;
    workspaceTasks = tasks;
    managedTask = tasks.find(task => task.id === id) || {id, missing:true};
    approvedStatus = '';
    approvedRows = taskRows = history.rows;
    render();
  } catch {
    if (request === approvedRequest && page === 11) main.innerHTML = empty('업무를 불러오지 못했어요.') + '<div>' + B('다시 시도','loadTaskDetail()','btn') + '</div>';
  }
}

function taskDetail() {
  const task = managedTask;
  if (!task || task.pending) return title('업무 상세') + '<p class="muted">업무를 불러오는 중…</p>';
  if (task.missing) return title('업무 상세') + empty('업무를 찾을 수 없어요. 삭제했거나 열람 범위를 벗어난 업무입니다.');
  const editable = !task.closed_on && task.can_edit !== false && !readOnly;
  const done = task.status === '완료';
  const latest = taskRows?.[0];
  const evidence = (taskRows || []).filter(row => row.url);
  const people = [...new Set([task.assignee,...(taskRows || []).map(row => row.author)].filter(Boolean))];
  const tile = (label,value) => '<div class="tile"><small>' + label + '</small><span class="mono">' + esc(value) + '</span></div>';
  return '<div class="stack slim">' + crumbs([['전체 업무','go(3)'],...(task.kpi_title ? [['#' + esc(task.kpi_no),'openManagedKpi(' + JSON.stringify(task.kpi_no) + ')']] : []),['TASK-' + task.id]]) +
    '<div class="pageTitle rule"><div class="row grow">' + chip('TASK-' + task.id,'line mono blue') + '<h1>' + esc(task.title) + '</h1>' + favoriteButton(task) + '</div><div class="row">' + deleteAction('task',task) +
    B('업무 변경 이력','openManagementHistory("task",' + task.id + ')','btn') + (!editable ? '' : done ? B(ic('undo') + '업무 재개','editManagedTask()','pri') :
      B(ic('edit') + '업무 정보 수정','editManagedTask()','btn') + B(ic('done') + '업무 완료','editManagedTask("완료")','btn') + B(ic('daily') + '이 업무에 활동 추가','beginDaily(managedTask)','pri')) + '</div></div></div>' +
    '<div class="split"><div class="stack"><section class="panel accent stack tightStack"><div class="between"><small>' + (done ? '완료 결과' : '다음 계획') + '</small>' + (latest ? '<small class="blue">최근 기록: <span class="mono">' + latest.work_date + '</span></small>' : '') + '</div><p class="note">' +
    esc((done ? task.completion : task.next_plan) || '아직 등록된 내용이 없어요.') + '</p><div class="tiles">' + tile('확정 기록',taskRows ? taskRows.length + '건' : '…') +
    tile('최근 활동',latest ? (latest.kind || '유형 미기록') : '없음') + tile('최근 조건',latest && conditionLine(latest) || '없음') + '</div></section>' +
    '<div class="between"><h2 class="big">누적 활동 이력 <span class="count">' + (taskRows ? '확정 ' + taskRows.length + '건' : '…') + '</span></h2><div class="seg soft">' + [['timeline','wave','타임라인 보기'],['table','list','표 보기']].map(([key,icon,label]) =>
      '<button class="' + (taskRecordsView === key ? 'on' : '') + '" aria-pressed="' + (taskRecordsView === key) + '" onclick="taskRecordsView=\'' + key + '\';render()">' + ic(icon) + label + '</button>').join('') + '</div></div>' +
    '<section id="taskRecords" aria-live="polite"></section></div>' +
    '<div class="stack"><section class="panel flush"><div class="panelHead"><h2>업무 세부 정보</h2>' + taskStateLabel(task.status) + '</div><div class="pad tightPad">' + factRows([
      ['소속 KPI',task.kpi_title ? B('#' + esc(task.kpi_no) + ' · ' + esc(task.kpi_title),'openManagedKpi(' + JSON.stringify(task.kpi_no) + ')','link wrapText') : 'KPI 미연결'],['업무 영역',esc(task.area)],['주 담당자',esc(task.assignee)],
      ['업무 참여자',esc((task.members || []).join(', '))],['기록 작성자',esc(people.join(', '))],['업무 시작일',esc(task.start_on || '미정'),true],['예상 종료일',esc(task.expected_end_on || '미정'),true]]) + '</div></section>' +
    '<section class="panel flush"><div class="panelHead"><h2>기본 공정 조건</h2></div><div class="pad tightPad">' + (defaultSummary(task) || '<p class="muted">등록된 기본 조건이 없어요.</p>') + '</div></section>' +
    (task.purpose ? '<section class="panel stack"><h2>업무 목적</h2><p class="note">'+esc(task.purpose)+'</p></section>' : '') +
    '<section class="panel stack" data-discussion="'+task.id+'"><h2>업무 댓글</h2></section>' +
    evidencePanel('task',task.id,editable && !done) +
    '<section class="panel flush"><div class="panelHead"><h2>근거 자료 <span class="count">' + evidence.length + '건</span></h2></div><div class="pad stack slim">' + (evidence.slice(0,10).map(row =>
      '<button class="box evidence" onclick="openApproved(' + Number(row.activity_id) + ')"><span class="mono blue">' + esc(row.url) + '</span><small>' + esc((row.author || '작성자 미기록') + ' · ' + row.work_date) + '</small></button>').join('') || '<p class="muted">기록에 연결된 자료가 없어요.</p>') + '</div></section></div></div>';
}

function drawTaskRecords() {
  const panel = $('#taskRecords');
  if (!panel) return;
  panel.innerHTML = !taskRows ? '<p class="muted">기록을 불러오는 중…</p>' : taskRows.length ? '' : empty('아직 확정한 기록이 없어요.');
  if (taskRows?.length) appendPages(panel,taskRows,taskRecordsView === 'table' ? recordTable : recordTimeline,30);
}

function recordTimeline(rows) {
  const part = (label,value) => value ? '<div><small>' + label + '</small><p class="note">' + esc(value) + '</p></div>' : '';
  return '<div class="timeline">' + rows.map(row => {
    const id = Number(row.activity_id), native = row.origin === 'Daily';
    return '<article class="panel stack tightStack"><div class="between timelineHead"><div class="row"><span class="mono">' + dateLabel(row.work_date) + '</span>' + chip(row.kind,'blue') +
      chip(native ? 'v' + row.version + (row.version > 1 ? ' (수정됨)' : '') : 'Excel 이관','line mono') + '<small>작성: ' + esc(row.author || '미기록') + (row.owners ? ' · 참여: ' + esc(row.owners) : '') + '</small></div><div class="row">' +
      B('상세','openApproved(' + id + ')','btn compact') + (native && row.can_edit && !readOnly ? B(ic('edit') + '수정','editDailyRecord(' + id + ')','btn compact') : '') + '</div></div>' + conditionFold(row) +
      '<div class="recordPair">' + part('수행 내용',row.body) + part('관찰 결과',[row.observation,row.result].filter(Boolean).join('\n')) + part('다음 계획',row.next_action) +
      (row.url ? '<div><small>근거 자료</small><p class="mono blue">' + esc(row.url) + '</p></div>' : '') + '</div></article>';
  }).join('') + '</div>';
}

function recordTable(rows) {
  return '<div class="scroll"><table class="recordTable"><thead><tr><th>업무일</th><th>유형</th><th>수행 내용</th><th>관찰 결과</th><th>작성자</th><th></th></tr></thead><tbody>' + rows.map(row =>
    '<tr><td class="mono">' + row.work_date + '</td><td>' + esc(row.kind || '—') + '</td><td><p class="clamp">' + esc(row.body) + '</p></td><td><p class="clamp">' + esc(row.result || row.observation || '—') + '</p></td><td>' + esc(row.author || '—') + '</td><td>' +
    B('상세','openApproved(' + Number(row.activity_id) + ')','link') + '</td></tr>').join('') + '</tbody></table></div>';
}

function editManagedTask(target = '') {
  const task = managedTask;
  if (!task) return;
  const reopening = task.status === '완료';
  const fields = (reopening ? '<p>상태 · 진행 중으로 재개</p>' :
    '<div class="formGrid"><label>상태<select aria-label="상태" name="status">' + taskStatusOrder.map(status =>
      '<option' + (status === (target || task.status) ? ' selected' : '') + '>' + status + '</option>').join('') + '</select></label>') +
    formField('담당자','assignee',task.assignee,{max:80}) + (reopening ? '' : '</div>') +
    (reopening ? '' : formField('완료 결과 요약','completion',task.completion,{multiline:true,hint:'상태를 완료로 바꿀 때 필수입니다.'})) +
    formField('업무 목적','purpose',task.purpose,{multiline:true}) + formField('다음 계획','next_plan',task.next_plan,{multiline:true}) + scheduleFields(task) +
    (reopening ? '' : defaultForm(task.defaults,task.inherited || {})) +
    formField(reopening ? '재개 사유' : '상태 변경 사유','reason','',{max:1000,multiline:true,required:reopening,hint:reopening ? '' : '대기로 바꿀 때 필수입니다.'});
  const [form, actions] = managementForm(fields,'saveManagedTask(event)',reopening ? '업무 재개 확정' : target ? '업무 완료 확정' : '업무 정보 저장');
  modal(reopening ? '업무 재개' : target ? '업무 완료' : '업무 정보 수정',form,actions);
  $('#managementForm').dataset.revision = task.revision;
  if (target) dlg.querySelector('[name=completion]').focus();
}

function saveManagedTask(event) {
  const id = managedTask.id;
  return postManagement(event,'task-management',managedTask.status === '완료' ? {id, status:'진행 중'} : {id},loadTaskDetail);
}

async function openManagementHistory(kind, id) {
  modal(kind === 'task' ? '업무 변경 이력' : 'KPI 변경 이력',
    '<section id="managementHistory" class="stack slim" aria-live="polite">이력을 불러오는 중…</section>',
    B('닫기', 'closeModal()', 'btn'));
  const panel = $('#managementHistory');
  try {
    const rows = await workspaceApi.changes(kind, id);
    const fields = {purpose:'업무 목적',previous:'이전 담당자',status:'상태',assignee:'담당자',next_plan:'다음 계획',completion:'완료 결과',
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
