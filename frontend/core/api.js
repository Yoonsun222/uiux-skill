// Keep SQLite HTTP contracts separate from DOM rendering.
const workspaceApi = (() => {
  // Read endpoints return decoded values. Mutations keep the HTTP status
  // for callers that handle conflicts and uncertain saves explicitly.
  async function read(request) {
    const response = await request;
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }
  const get = url => fetch(url, {cache:'no-store'});
  const post = (url, value, signal) => fetch(url, {
    signal,
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(value)
  });
  return {
    create: (isTask, data) => post(isTask ? 'kpi-tasks' : 'kpis', data),
    manage: (endpoint, data) => post(endpoint, data),
    changes: (kind, id) => read(get('management-history?kind=' + kind + '&id=' + encodeURIComponent(id))),
    activityLog: filters => post('activity-log',filters),
    backup: (path, data) => data ? post(path, data) : get(path),
    areas: () => read(get('work-areas')),
    checkNumber: (no,quarter) => read(get('check-number?' + new URLSearchParams({no,quarter}))),
    myDrafts: () => read(get('my-drafts')),
    savedRecords: () => read(get('saved-records')),
    personal: async data => {
      const response = await post('personal',data);
      const item = await response.json();
      if (!response.ok) throw Error(item.error || '저장하지 못했어요.');
      return item;
    },
    favorite: (id,favorite) => post('task-favorite',{id,favorite}),
    saveDraft: (id,version,row) => post('workspace-draft',{id,version,row},AbortSignal.timeout(15000)),
    people: query => read(get('people?' + new URLSearchParams(query))),
    importPending: () => read(get('import-pending')),
    exportFile: range => post('export',range),
    trash: () => read(get("trash")),
    tasks: () => read(get('workspace-tasks')),
    kpis: () => read(get('kpis')),
    history: date => read(get('workspace-history' + (date ? '?date=' + encodeURIComponent(date) : ''))),
    historyPage: params => read(post('history-page',params)),
    versions: id => read(get('workspace-versions?id=' + id)),
    revise: (id,version,body,result,reason) => post('workspace-revise',{id,version,body,result,reason}),
    publish: records => post('workspace-records',records)
  };
})();
