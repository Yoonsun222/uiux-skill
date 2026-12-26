let demoTaskView = false;
function go(p, showDemoTasks = false){
  if ((p===17 && account?.role!=='관리자' && !account?.dashboard) || (p>=15 && !connectedWorkspace)) p=0;
  if (connectedWorkspace) today = localWorkDate();
  demoTaskView = p === 3 && showDemoTasks;
  if (p === 7 && connectedWorkspace) {
    if (account.role !== '관리자') return msg('자료 가져오기는 관리자만 사용할 수 있어요.');
    location.assign('./?from=workspace');
    return;
  }
  dlg.close();
  if(!$('#veil').hidden) menu();
  page = p;
  focusId = -1;
  tab = filter = 0;
  render();
  scrollTo(0,0);
  if(p===4) $('#query').focus({preventScroll:true});
  if(!connectedWorkspace) return;
  if(p===0) loadHome();
  if(p===1){ loadApproved(); if(!readOnly) loadDailyTasks(); }
  if(p===2) loadKpis();
  if(p===3 && !demoTaskView) loadWorkspaceTasks();
  if(p===9) loadPeriod();
  if(p===10) loadKpiDetail();
  if(p===11) loadTaskDetail();
  if(p===12 || p===13) loadCreateOptions();
  if(p===14) loadEditor();
}
// Detail pages keep their parent selected in the sidebar.
const parentPage = {10:2, 11:3, 12:2, 13:3, 14:1};
const dateLabel = d => d + ' (' + weekday(d) + ')';

function nav(){
  document.body.classList.toggle('collapsed',db.collapsed&&innerWidth>1100);
  $('aside').innerHTML = shellAside(account, parentPage[page] ?? page, {drafts:db.drafts.length+kpiDrafts.length});
  $('header').innerHTML = '<div class="flex grow">' + I('menu','menu()','메뉴','mobile') +
    I('panel','db.collapsed=!db.collapsed;save();nav()','메뉴 접기 또는 펼치기','desktop') + topbarContext() + '</div>' +
    '<div class="flex">' + topbarActions() + (account ? '<a class="btn" href="account">계정</a>' : '') + '</div>';
  const picker = $('.areaPicker');
  if (picker) workspaceApi.areas().then(areas=>{
    if (!picker.isConnected) return;
    for (const area of areas) if (area!==filterArea) picker.add(new Option(area,area));
  }).catch(()=>msg('업무 영역을 불러오지 못했어요.'));
}

let filterArea = '';
function inArea(row) {
  return !filterArea || row.area===filterArea;
}

function areaPicker() {
  if (account?.area!=='*' || ![0,2,3,4,5,9,15,16,17].includes(page))
    return '<span class="chip line hide">' + esc(account ? (account.area === '*' ? '전체 영역' : account.area) : '장비 A') + '</span>';
  return '<select class="areaPicker" aria-label="업무 영역 선택" onchange="switchArea(this.value)"><option value="">전체 업무 영역</option>'+
    (filterArea ? '<option selected>'+esc(filterArea)+'</option>' : '')+'</select>';
}

function switchArea(area) {
  filterArea = area;
  boardFilter.area = area;
  boardFilter.member = boardFilter.owner = '';
  boardFilter.hidden.clear();
  selectedRecords.clear();
  comparedRows = [];
  go(page);
}

function topbarContext(){
  if (page === 1) return dailyDatePicker();
  if (page === 14) return editorCrumbs();
  const board = page === 2 && connectedWorkspace;
  return areaPicker() +
    '<label class="search">' + ic('search') + (board ?
      '<input id="boardQuery" type="search" aria-label="보드 검색" placeholder="KPI 번호, 업무명, 조건, 담당자로 좁히기" value="' + esc(boardFilter.q) + '" oninput="boardFilter.q=this.value;renderKpiRows()">' :
      '<input id="query" type="search" aria-label="검색어" placeholder="업무명, 키워드 또는 KPI 번호 검색" value="' + esc(page === 4 ? search.q : '') +
      '" oninput="if(page===4){search.q=this.value;results()}" onkeydown="if(event.key===\'Enter\'&&!event.isComposing&&page!==4)searchFromHeader(this.value)">') + '</label>';
}

function topbarActions(){
  if ((page === 1 && !readOnly) || page === 14) return draftStatusPill();
  return '<time class="hide">' + dateLabel(today) + '</time>' +
    (readOnly ? '' : B(ic('plus') + '새 Daily 활동 작성', 'add(-1,connectedWorkspace?localWorkDate():today)', 'pri'));
}

function searchFromHeader(value){
  search = {...clone(defaults), q:value};
  go(4);
}
const title=(s,sub='',a='',rule='')=>`<div class="pageTitle ${rule}"><div><h1>${s}</h1>${sub?'<small>'+sub+'</small>':''}</div>${a?'<div class="row">'+a+'</div>':''}</div>`
const crumbs = items => '<nav class="crumbs" aria-label="현재 위치">' + items.map(([label,action]) =>
  action ? B(label,action) : '<span class="mono">' + label + '</span>').join(ic('right')) + '</nav>';
function closeModal(){
  if(publishing) return;
  dlg.close();
}
dlg.addEventListener('cancel',e=>{e.preventDefault();closeModal()})
function modal(n,h,f=''){dlg.innerHTML=`<div class="dialogHead"><h2>${n}</h2>${I('x','closeModal()','닫기')}</div><section>${h}<p id="err" role="alert"></p></section>${f?'<footer>'+f+'</footer>':''}`;if(!dlg.open)dlg.showModal();dlg.scrollTop=0}
