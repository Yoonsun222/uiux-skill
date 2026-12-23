function applyAccountView(){
  if(!account) return;
  if(account.role !== '관리자') document.querySelector('aside [title="자료 가져오기"]')?.remove();
  if(!readOnly) return;
  main.querySelectorAll('button[onclick^="add("]').forEach(button=>button.remove());
  if(page===1){
    const sheet=main.querySelector('.sheetwrap');
    sheet?.previousElementSibling?.remove();
    sheet?.nextElementSibling?.remove();
    sheet?.remove();
    const status=document.querySelector('#dailyTaskStatus');
    if(status) status.textContent='';
  }
}
function render(){document.body.dataset.page=page;nav();main.innerHTML=[home,daily,kpi,allTasks,explore,favorites,drafts,review,settings,historyDemo.view][page]();applyAccountView();if(page===5 && connectedWorkspace)loadWorkspaceTasks();if(page===8 && account?.role==="관리자")loadBackups();if(page===4)results();else if(page===1){
  displayApproved();
  if(main.querySelector('.entry thead input')) updateDraftSelection();
}}
document.addEventListener('keydown',e=>{if(dlg.open||e.isComposing)return;if(e.key==='/'&&!e.target.matches('input,textarea,select')){e.preventDefault();go(4)}
if(e.key==='Escape' && $('aside').classList.contains('open'))menu();
if(e.target.closest('.entry')&&e.key==='Enter'&&!e.shiftKey&&e.target.matches('textarea')){e.preventDefault();if(e.ctrlKey||e.metaKey)confirmShare(e.target.closest('tr').id.slice(1));else e.target.blur()}})
window.addEventListener('resize',()=>document.body.classList.toggle('collapsed',db.collapsed&&innerWidth>1100))
if(location.hash==='#history')page=9
if(!connectedWorkspace && location.hash==='#explore') page=4
if(!connectedWorkspace && location.hash==='#favorites') page=5
if(page!==9)save()
render()
if (connectedWorkspace && page===0) loadHome();
