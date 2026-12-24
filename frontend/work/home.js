function homeShortcuts() {
  return metricCards([
    ['진행 중인 업무', 'list', T.filter(task => task.s === 0).length, '', 'openActiveTasks()'],
    ['작성 중인 초안', 'edit', db.drafts.length, '', 'go(6)'],
    ['오늘의 활동 기록', 'daily', L.filter(log => log.d === today).length, '', 'openTodayRecords()']
  ]);
}

function metricCards(cards) {
  return '<nav class="metrics" aria-label="업무 바로가기">' + cards.map(([label,icon,count,note,action]) =>
    B('<span class="metricLabel">' + label + ic(icon) + '</span><span class="metricValue"><strong>' + count + '건</strong><small>' + note + '</small></span>',action,'metric')
  ).join('') + '</nav>';
}

function home() {
  if (!connectedWorkspace) return workspace();
  return title('공정 분석 워크스페이스 홈','오늘 작성 중인 초안과 참여 중인 업무를 확인하고 바로 기록을 이어갑니다.') +
    '<div id="homeMetrics">' + homeMetrics() + '</div>' +
    '<div class="split homeOverview"><section id="teamInbox" class="panel stack tightStack" aria-label="내 알림"></section><section id="dailyRing" class="panel"></section></div>' +
    '<div class="split"><section class="panel flush" id="homeWork" aria-live="polite"><p class="pad muted">업무와 기록을 불러오는 중…</p></section>' +
    '<div class="stack"><section class="panel flush" id="homeFeed"></section><section class="panel stack tightStack" id="homeConditions"></section></div></div>';
}

function homeMetrics(tasks = [], kpis = [], records = [], pending = null) {
  const mine = tasks.filter(myTask);
  const count = status => mine.filter(task => task.status === status).length;
  const open = kpis.filter(kpi => !kpi.closed_on);
  const weekEnd = day(today, 6 - (new Date(today).getUTCDay() + 6) % 7);
  const due = open.filter(kpi => kpi.due_on && kpi.due_on <= weekEnd).length;
  const written = records.filter(row => row.author === workspaceActor()).length;
  const drafts = db.drafts.filter(row => row.d === today && (!filterArea || tasks.some(task=>task.id===row.taskId))).length;
  return metricCards([
    ['오늘 내 Daily 기록','daily',written,'확정됨 · 임시초안 ' + drafts + '건','openTodayRecords()'],
    ['진행 중 KPI','flag',open.length,due ? '이번 주까지 목표 기한 ' + due + '건' : '이번 주 기한 없음','go(2)'],
    ['내 담당 업무','list',mine.length,'진행 ' + count('진행 중') + ' · 대기 ' + count('대기') + ' · 미착수 ' + count('미착수'),'openMyTasks()'],
    pending !== null && !filterArea ? ['Excel 이관 검토 대기','up',pending,pending ? '원문 대조와 승인 필요' : '검토할 조각 없음','go(7)'] :
    ['오늘 확정된 팀 활동','done',records.length,'열람 가능한 업무 기준','openTodayRecords()']
  ]);
}

function workspaceActor() {
  return account?.name || '분석자 A';
}

function myTask(task) {
  return task.assignee === workspaceActor() && task.status !== '완료' && !task.closed_on;
}

function myActiveTask(task) {
  return task.status === '진행 중' && myTask(task);
}

function openMyTasks() {
  taskView = {workspaceTaskScope:'mine'};
  go(3);
}

function todayDraft(id, workDate) {
  return db.drafts.find(row => row.taskId === id && row.d === workDate && row.who === workspaceActor());
}

function startHomeDaily(id) {
  const workDate = localWorkDate();
  if (workDate !== today) return go(0);
  const task = workspaceTasks.find(item => item.id === id);
  if (task && myTask(task)) beginDaily(task, workDate);
}

// Resume the day's draft for this task unless a separate row is requested.
function beginDaily(task, workDate = localWorkDate(), separate = false) {
  const existing = !separate && todayDraft(task.id, workDate);
  if (existing) return resume(existing.id);
  const source = task.effective ? task : dailyTask({taskId:task.id});
  const row = {...blank(-1, workDate), taskId:task.id, taskTitle:task.title, c:defaultsForTask(source), who:workspaceActor(), members:workspaceActor()};
  db.drafts.unshift(row);
  save();
  resume(row.id);
}

function conditionValues(item, limit = 3) {
  return ['호기','설비명','Recipe','Step','Sensor','Layer','PM'].map(key => item.effective?.[key]).filter(Boolean).slice(0,limit);
}

function homeTaskRow(task, workDate, done) {
  const id = Number(task.id);
  const count = db.drafts.filter(row => row.taskId === id && row.d === workDate).length;
  const viewing = task.can_edit === false;
  const values = conditionValues(task);
  const line = [task.next_plan && '다음 계획: ' + task.next_plan, task.expected_end_on && '예상 종료 ' + task.expected_end_on].filter(Boolean).join(' · ');
  return '<article class="line"><div class="grow stack slim"><div class="row">' + (task.kpi_no ? chip('#' + task.kpi_no,'mono blue') : chip('KPI 미연결')) +
    chip(task.area) + taskStateLabel(task.status) + B(esc(task.title),'openWorkspaceTask(' + id + ')','name') + (done ? chip('오늘 작성 완료','green') : '') + '</div><small>' + esc(line || '등록된 다음 계획 없음') +
    (values.length ? ' · 조건: <span class="mono">' + esc(values.join(' · ')) + '</span>' : '') + '</small></div><div class="row">' +
    (count ? chip('초안 ' + count + '건','solid') : '') +
    (viewing ? B('상세 보기','openWorkspaceTask(' + id + ')','btn') :
      B(count ? '오늘 활동 이어쓰기' : done ? '활동 추가' : '기록 작성','startHomeDaily(' + id + ')','btn')) + '</div></article>';
}

function homeDailyList(tasks, records, workDate) {
  const written = new Set(records.filter(row => row.author === workspaceActor()).map(row => row.task_id));
  const active = tasks.filter(task => myActiveTask(task) && task.can_edit !== false);
  const complete = active.filter(task => written.has(task.id)).length;
  const rank = task => written.has(task.id) * 10 + (task.can_edit === false) * 5 + ['진행 중','대기','미착수'].indexOf(task.status);
  const rows = tasks.toSorted((a,b) => rank(a) - rank(b));
  const draw = list => list.map(task => homeTaskRow(task,workDate,written.has(task.id))).join('');
  const percent = active.length ? Math.round(100*complete/active.length) : 0;
  $('#dailyRing').innerHTML = '<div class="completionRing" aria-hidden="true" style="--rate:'+percent+'%"><strong>'+
    (active.length ? percent+'%' : '—')+'</strong></div><div class="stack slim"><h2>오늘의 Daily 작성률</h2>'+
    '<small>진행 중인 내 업무 기준</small><div class="row">'+chip('작성 '+complete+'건','blue')+
    chip('남은 업무 '+(active.length-complete)+'건')+'</div></div>';
  if (!rows.length) return '<p class="pad muted">내가 담당한 미완료 업무가 없어요.</p>';
  return '<div class="lines">' + draw(rows.slice(0,8)) + '</div>' +
    (rows.length > 8 ? '<details class="moreRows"><summary>나머지 ' + (rows.length - 8) + '건 펼치기</summary><div class="lines">' + draw(rows.slice(8)) + '</div></details>' : '');
}

function feedLine(row) {
  return '<button class="line feedLine" onclick="openApproved(' + Number(row.activity_id) + ')"><span class="between"><span class="mono blue">' +
    esc([row.kpi_no && '#' + row.kpi_no,row.task].filter(Boolean).join(' · ')) + '</span><time>' + md(row.work_date) + '</time></span><span class="clamp">' +
    esc(row.body) + '</span><small>작성: ' + esc(row.author || '미기록') + (row.version > 1 ? ' · 수정됨 (v' + row.version + ')' : '') + '</small></button>';
}

// Chips come from the user's saved searches and the conditions of their own tasks.
let homeSearches = [];
function openHomeSearch(index) {
  search = {...clone(defaults),...clone(homeSearches[index].s)};
  go(4);
}

async function loadHome() {
  const panel = $('#homeWork');
  if (!panel) return;
  const workDate = today;
  try {
    const [allTasks,allKpis,allRecords,recent,review] = await Promise.all([
      workspaceApi.tasks(),
      workspaceApi.kpis(),
      workspaceApi.history(workDate),
      workspaceApi.historyPage({page:1,filterArea}),
      account?.role === '관리자' ? workspaceApi.importPending() : null
    ]);
    if (panel !== $('#homeWork')) return;
    const tasks = allTasks.filter(inArea), kpis = allKpis.filter(inArea), records = allRecords.filter(inArea);
    workspaceTasks = tasks;
    managedKpis = kpis;
    refreshInbox(tasks,kpis);
    const mine = tasks.filter(myTask);
    $('#homeMetrics').innerHTML = homeMetrics(tasks,kpis,records,review?.pending ?? null);
    panel.innerHTML = '<div class="panelHead"><div class="row"><h2>내 담당 업무</h2><small>기록을 작성하거나 상세 이력으로 이동합니다</small></div>' +
      B('전체 업무 보기 ' + ic('arrow'),'go(3)','link') + '</div>' +
      homeDailyList(mine,records,workDate);
    approvedRows = recent.rows.slice(0,5);
    $('#homeFeed').innerHTML = '<div class="panelHead"><h2>최근 확정된 팀 활동</h2>' + B('기간별 이력 ' + ic('arrow'),'go(9)','link') + '</div><div class="lines">' +
      (approvedRows.map(feedLine).join('') || '<p class="pad muted">아직 확정된 기록이 없어요.</p>') + '</div>';
    const seen = new Set();
    homeSearches = [...db.saved.map(item => ({n:item.n,s:item.s})),...mine.map(task => {
      const e = task.effective || {};
      return {n:[e.호기 || e.설비명,e.Recipe,e.Sensor].filter(Boolean).join(' · '),s:{unit:e.호기 || '',equipment:e.호기 ? '' : e.설비명 || '',recipe:e.Recipe || '',sensor:e.Sensor || ''}};
    })].filter(item => item.n && !seen.has(item.n) && seen.add(item.n)).slice(0,8);
    $('#homeConditions').innerHTML = '<h2>자주 찾는 조건</h2><small>저장한 검색과 내 업무의 기본 조건으로 과거 확정 기록을 찾습니다.</small><div class="row">' +
      (homeSearches.map((item,i) => B(esc(item.n),'openHomeSearch(' + i + ')','chip line mono wrapText')).join('') || B('분석 탐색 열기 ' + ic('arrow'),'go(4)','link')) + '</div>';
  } catch {
    if (panel !== $('#homeWork')) return;
    panel.innerHTML = '<div class="pad stack tightStack">' + empty('업무와 기록을 불러오지 못했어요.') +
      '<div>' + B('다시 시도','loadHome()','btn') + '</div></div>';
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
