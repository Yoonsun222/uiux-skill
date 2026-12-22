// Keep SQLite HTTP contracts separate from DOM rendering.
const workspaceApi = (() => {
  const get = url => fetch(url, {cache:'no-store'});
  const post = (url, value, signal) => fetch(url, {
    signal,
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(value)
  });
  return {
    create: (isTask, data) => post(isTask ? 'kpi-tasks' : 'kpis', data),
    manage: (endpoint, data) => post(endpoint, data),
    changes: (kind, id) => get('management-history?kind=' + kind + '&id=' + encodeURIComponent(id)),
    activityLog: filters => post('activity-log',filters),
    backup: (path, data) => data ? post(path, data) : get(path),
    favorite: (id,favorite) => post('task-favorite',{id,favorite}),
    saveDraft: (id,version,row) => post('workspace-draft',{id,version,row},AbortSignal.timeout(15000)),
    tasks: () => get('workspace-tasks'),
    kpis: () => get('kpis'),
    history: date => get('workspace-history' + (date ? '?date=' + encodeURIComponent(date) : '')),
    historyPage: params => post('history-page',params),
    versions: id => get('workspace-versions?id=' + id),
    revise: (id,version,body,result,reason) => post('workspace-revise',{id,version,body,result,reason}),
    publish: records => post('workspace-records',records)
  };
})();

function dailyPayload(selected) {
    const plans = new Map(selected.filter(row => row.rule).map(row =>
      [taskPlanKey(row), row.rule === 1 ? row.next : '']
    ));
    return selected.map(row => ({
      draft_id: row.id, draft_version: draftBase.get(row.id)?.version,
      work_date: row.d, task: draftTaskName(row), task_id: row.taskId, body: row.what,
      result: row.result, next_action: plans.get(taskPlanKey(row)) ?? currentTaskPlan(row), change_plan: Boolean(row.rule),
      author: row.who, owners: row.members, kind: types[row.type],
      method: row.method, memo: row.memo, url: row.url, mode: row.c?.mode,
      conditions: row.c ? Object.fromEntries(fields.map((field, i) => [field, value(row.c, i)])) : {}
    }));
}
