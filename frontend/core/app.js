const pages = [home,daily,kpi,allTasks,explore,favorites,drafts,review,settings,historyPeriod,kpiDetail,taskDetail,kpiCreate,taskCreate,editorPage,Insights.page,Insights.page,Insights.page];

function render() {
  document.body.dataset.page = page;
  nav();
  main.innerHTML = pages[page]();
  for (const panel of main.querySelectorAll('[data-discussion]')) loadDiscussion(panel);
  for (const panel of main.querySelectorAll('[data-trend]')) loadTrend(panel);
  for (const panel of main.querySelectorAll('[data-evidence]')) loadEvidence(panel);
  for (const field of main.querySelectorAll('[data-draft] .fileField')) {
    drawFiles(field,draft(field.closest('[data-draft]').dataset.draft).files || []);
  }
  if (page >= 15) Insights.load();
  if (page === 4) results();
  if (page === 5 && connectedWorkspace) loadWorkspaceTasks();
  if (page === 8 && account?.role === '관리자') loadBackups();
  if (page === 9) showPeriod();
  if (page === 11) drawTaskRecords();
  if (page === 14 && connectedWorkspace) showEditorHistory();
  if (page === 1) {
    displayApproved();
    if ($('#selectAll')) updateDraftSelection();
  }
}

document.addEventListener('keydown', e => {
  if (dlg.open || e.isComposing) return;
  if (e.key === '/' && !e.target.matches('input,textarea,select')) {
    e.preventDefault();
    const field = $('#query') || $('#boardQuery');
    if (field) field.focus();
    else go(4);
  }
  if (e.key === 'Escape' && $('aside').classList.contains('open')) menu();
  const card = e.target.closest('[data-draft]');
  if (card && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    confirmShare(card.dataset.draft);
  }
});
document.addEventListener('click', e => {
  for (const open of document.querySelectorAll('details.menu[open]')) if (!open.contains(e.target)) open.open = false;
});
window.addEventListener('resize',()=>document.body.classList.toggle('collapsed',db.collapsed&&innerWidth>1100))

// Account and import pages link back with a page name in the hash.
const startPage = shellGroups.flatMap(([,items]) => items).find(item => '#' + item[3] === location.hash)?.[2];
const openLog = location.hash === '#log';
if (location.hash) history.replaceState(null,'',location.pathname + location.search);
save();
if (openLog && account?.role === '관리자') {
  go(8);
  openActivityLog();
} else if (Number.isInteger(startPage) && startPage !== 7) go(startPage);
else {
  render();
  if (connectedWorkspace) loadHome();
}
