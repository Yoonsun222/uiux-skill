function homeShortcuts() {
  const shortcuts = [
    ['진행 중인 업무', T.filter(task => task.s === 0).length, 'openActiveTasks()'],
    ['작성 중인 초안', db.drafts.length, 'go(6)'],
    ['오늘의 활동 기록', L.filter(log => log.d === today).length, 'openTodayRecords()']
  ];
  return shortcutButtons(shortcuts);
}

function shortcutButtons(shortcuts) {
  return '<nav class="homeShortcuts" aria-label="업무 바로가기">' +
    shortcuts.map(([label, count, action], index) =>
      B('<span class="shortcutIcon">' + ic(['list','edit','cal'][index]) + '</span><span>' + label + '</span><strong>' + count + '<small>건</small></strong>' + ic('right'), action)
    ).join('') + '</nav>';
}
function home() {
  if (!connectedWorkspace) return workspace();
  const label = new Intl.DateTimeFormat('ko-KR', {dateStyle:'full'}).format(new Date(today + 'T00:00:00'));
  return title('오늘의 업무', ic('cal') + esc(label), B(ic('edit')+'새 기록','add(-1,localWorkDate())','pri')) +
    '<div id="liveHomeShortcuts">' + shortcutButtons([['작성 중인 초안', db.drafts.length, 'go(6)']]) + '</div>' +
    '<section class="panel top" id="homeWork" aria-live="polite">SQLite 업무와 기록을 불러오는 중…</section>';
}

function openAllTasksFromHome() {
  go(3);
}

function workspaceActor() {
  return account?.name || '분석자 A';
}

function myActiveTask(task) {
  return task.status === '진행 중' && task.assignee === workspaceActor() && !task.closed_on;
}

function openMyActiveTasks() {
  go(3);
  const scope = $('#workspaceTaskScope');
  if (scope) scope.value = 'mine';
}

function todayDraft(id, workDate) {
  return db.drafts.find(row => row.taskId === id && row.d === workDate && row.who === workspaceActor());
}

function startHomeDaily(id) {
  const workDate = localWorkDate();
  if (workDate !== today) return go(0);
  const task = workspaceTasks.find(item => item.id === id);
  if (!task || !myActiveTask(task) || !task.kpi_title) return;
  const existing = todayDraft(id, workDate);
  if (existing) return resume(existing.id);
  const row = {...blank(-1, workDate), taskId:id, taskTitle:task.title, who:workspaceActor(), members:workspaceActor()};
  db.drafts.unshift(row);
  save();
  resume(row.id);
}

function homeDailyList(mine, records, workDate) {
  const written = new Set(records.filter(row => row.author === workspaceActor() &&
    row.work_date === workDate).map(row => row.task_id));
  const pending = [], complete = [], unlinked = [], viewing = [];
  for (const task of mine) {
    const id = Number(task.id);
    const done = written.has(id);
    const draft = todayDraft(id, workDate);
    const group = !task.kpi_title ? unlinked : task.can_edit === false ? viewing : done ? complete : pending;
    const info = [task.area, task.kpi_title && '#' + task.kpi_no, task.next_plan && '다음 계획 · ' + task.next_plan];
    const action = group === unlinked ? tag('KPI 미연결') : group === viewing ? tag('조회 전용') :
      (done ? tag('작성 완료') : '') + (draft || !done ?
        B(draft ? '이어서 작성' : 'Daily 작성', 'startHomeDaily(' + id + ')', 'btn') : '');
    group.push('<div class="homeDailyRow"><div>' + B(esc(task.title), 'openWorkspaceTask(' + id + ')', 'name') +
      '<small>' + esc(info.filter(Boolean).join(' · ')) + '</small></div>' + action + '</div>');
  }
  const total = pending.length + complete.length;
  return (total ? '<div class="between dailyMeter"><b>오늘의 Daily</b><span>' + complete.length + ' / ' + total +
    '건 완료</span></div><progress aria-label="오늘 내 Daily 작성" value="' + complete.length + '" max="' + total + '"></progress>' +
    (pending.length ? '<h3>미작성 ' + pending.length + '건</h3>' + pending.join('') : '<p>오늘의 Daily를 모두 작성했어요.</p>') +
    (complete.length ? '<details class="sp"><summary>작성 완료 ' + complete.length + '건</summary>' + complete.join('') + '</details>' : '') : '') +
    (viewing.length ? '<h3 class="sp">조회 전용 ' + viewing.length + '건</h3><p class="muted">작성이 필요하면 관리자에게 업무 참여 등록을 요청하세요.</p>' + viewing.join('') : '') +
    (unlinked.length ? '<h3 class="sp">KPI 미연결 ' + unlinked.length + '건</h3><p class="muted">Daily 작성 집계에서 제외됩니다.</p>' + unlinked.join('') : '');
}

async function loadHome() {
  const panel = $('#homeWork');
  const shortcuts = $('#liveHomeShortcuts');
  if (!panel || !shortcuts) return;
  const workDate = today;
  try {
    const responses = await Promise.all([
      workspaceApi.tasks(),
      workspaceApi.history(workDate)
    ]);
    if (responses.some(response => !response.ok)) throw new Error();
    const [tasks, records] = await Promise.all(responses.map(response => response.json()));
    if (panel !== $('#homeWork')) return;
    workspaceTasks = tasks;
    const mine = tasks.filter(myActiveTask);
    shortcuts.innerHTML = shortcutButtons([
      ['내 진행 중 업무', mine.length, 'openMyActiveTasks()'],
      ['작성 중인 초안', db.drafts.length, 'go(6)'],
      ['오늘의 전체 활동', records.length, 'openTodayRecords()']
    ]);
    panel.innerHTML = '<div class="between"><div><h2>내 진행 중 업무</h2><small>' + esc(workspaceActor()) + '</small></div>' +
      B('전체 업무', 'openAllTasksFromHome()', 'link') + '</div>' +
      (mine.length ? homeDailyList(mine, records, workDate) : empty('내가 맡은 진행 중 업무가 없어요.'));
  } catch {
    panel.innerHTML = empty('SQLite 업무와 기록을 불러오지 못했어요.') +
      B('다시 불러오기', 'loadHome()', 'btn sp');
  }
}

function openTodayRecords() {
  if (connectedWorkspace) today = localWorkDate();
  date = today;
  go(1);
  if(connectedWorkspace) return jumpToSaved();
  const heading = document.getElementById('sharedRecords');
  heading.focus({preventScroll: true});
  heading.scrollIntoView({block: 'start'});
}
function openActiveTasks() {
  go(3, true);
  filter = 1;
  render();
}
