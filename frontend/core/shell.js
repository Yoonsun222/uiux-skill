// Navigation shared by the workspace, account and import documents.
const icons = {
  home:'M4 10.5 12 4l8 6.5V20h-5.5v-6h-5v6H4Z',
  cal:'M4 5h16v15H4zM4 9.5h16M8 3v4m8-4v4',
  daily:'M20 10V5H4v15h7M4 9.5h16M8 3v4m8-4v4m-3 13 .7-3L19 11.7l2.3 2.3-5.3 5.3Z',
  chart:'M6 20V11m6 9V4m6 16v-6',
  list:'M4 6h.01M8 6h12M4 12h.01M8 12h12M4 18h.01M8 18h12',
  search:'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0m-1.8 4.7L21 21',
  star:'m12 3.5 2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6-4.5-4.2 6.1-.7Z',
  clock:'M4 12a8 8 0 1 0 2.6-5.9M4 4v4.5h4.5M12 7.5V12l3 2',
  edit:'M4 20l.9-4L16 4.9 19.1 8 8 19.1ZM13.5 7.4l3.1 3.1',
  up:'M12 15.5V4M7.5 8.5 12 4l4.5 4.5M4 15v5h16v-5',
  settings:'M4 7h9m5 0h2M4 17h2m5 0h9M15.5 4.5v5M8.5 14.5v5',
  shield:'M12 3.5 19 6v6c0 4.2-3 7.2-7 8.5-4-1.3-7-4.3-7-8.5V6ZM9 12l2.2 2.2L15.5 10',
  plus:'M5 12h14M12 5v14', x:'M6 6l12 12M6 18 18 6', check:'m5 12.5 4.5 4.5L19 7.5',
  done:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M8 12.5l3 3 5.5-6',
  arrow:'M4 12h15m-6-6 6 6-6 6', right:'m9 5 7 7-7 7', left:'m15 5-7 7 7 7', down:'m6 9 6 6 6-6',
  menu:'M4 7h16M4 12h16M4 17h16', panel:'M4 5h16v14H4zM9.5 5v14',
  grid:'M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z',
  board:'M4 4h16v16H4zM8 8v8m4-8v4m4-4v6', lanes:'M4 5h16v5.5H4zM4 13.5h16V19H4z',
  tree:'M4 4.5h6v5H4zM14 4.5h6v5h-6zM14 14.5h6v5h-6zM10 7h4m-2 0v10h2',
  compare:'M4 8h15l-4-4M20 16H5l4 4', file:'M6 3.5h8l4.5 4.5V20.5H6zM14 3.5V8h4.5M9 12.5h6M9 16h6',
  copy:'M8.5 8.5h11v12h-11zM5 15.5V4h10', trash:'M5 7h14M9.5 7V4h5v3M7 7l.8 13h8.4L17 7M10.5 11v5m3-5v5',
  flag:'M6 21V4h12l-3 4.5 3 4.5H6', warn:'M12 4 2.5 20h19ZM12 10v5m0 2.5v.01',
  info:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 11v5.5M12 7.5v.01',
  open:'M14 4h6v6M20 4l-9 9M10 5H4v15h15v-6', undo:'M4 9h11a5 5 0 0 1 0 10H8M8 5 4 9l4 4',
  users:'M12.5 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0M2.5 20c0-4 2.5-6 6.5-6s6.5 2 6.5 6M18 8v6m-3-3h6',
  wave:'M3 12h4l3-8 4 16 3-8h4', cube:'m12 3 8 4.5v9L12 21l-8-4.5v-9Zm0 18v-9L4 7.5m8 4.5 8-4.5',
  temp:'M9.5 14V5.5a2.5 2.5 0 1 1 5 0V14a4.5 4.5 0 1 1-5 0', layers:'m12 4 9 4.5-9 4.5-9-4.5Zm-9 8.5 9 4.5 9-4.5'
};
function ic(name) {
  return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[name]+'"/></svg>';
}

const shellGroups = [
  ['워크스페이스', [['홈','home',0,'home'],['Daily','daily',1,'daily'],['업무 캘린더','cal',16,'calendar'],['팀장 대시보드','chart',17,'leader']]],
  ['업무 관리', [['KPI 관리','chart',2,'kpi'],['전체 업무','list',3,'tasks'],['분석 탐색','search',4,'explore'],['분석 지식 라이브러리','layers',15,'library']]],
  ['개인 보관함', [['즐겨찾기','star',5,'favorites'],['기간별 이력','clock',9,'history'],['임시 저장','edit',6,'drafts']]],
  ['데이터', [['자료 가져오기','up',7,'import'],['시스템 관리','shield','account','account'],['설정','settings',8,'settings']]]
];

// Workspace pages are buttons. Other documents link back with a page hash.
function shellAside(user, active, {drafts=null, linked=false}={}) {
  const safe = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
  const admin = user?.role === '관리자';
  const item = ([label,icon,page,slug]) => {
    if ((!user && page>=15) || (page===17 && !admin && !user?.dashboard)) return '';
    if (user && !admin && (slug === 'import' || slug === 'account')) return '';
    if (!user && slug === 'account') return '';
    const body = ic(icon)+'<span>'+label+'</span>'+(slug === 'drafts' && drafts !== null ? '<b>'+drafts+'</b>' : '');
    const attrs = 'class="nav'+(page === active ? ' on' : '')+'" title="'+label+'"'+(page === active ? ' aria-current="page"' : '');
    if (slug === 'account') return '<a '+attrs+' href="account">'+body+'</a>';
    if (linked) return '<a '+attrs+' href="'+(slug === 'import' ? './?from=workspace' : 'workspace#'+slug)+'">'+body+'</a>';
    return '<button '+attrs+' onclick="go('+page+')">'+body+'</button>';
  };
  const area = user ? (user.area === '*' ? '전체 영역' : user.area) : '장비 A';
  return '<div class="brand"><i>DF</i><span><strong>DeepFlow</strong><small>AS/DAT 분석 기록</small></span></div>'+
    '<nav aria-label="주 메뉴">'+shellGroups.map(([label,items])=>'<div class="group">'+label+'</div>'+items.map(item).join('')).join('')+'</nav>'+
    '<div class="profile"><span><b>'+safe(user?.name || '분석자 A')+'</b><small>'+safe(user?.role || '데모')+'</small></span>'+
    '<em title="'+safe(area)+'">'+safe(area)+'</em></div>';
}
