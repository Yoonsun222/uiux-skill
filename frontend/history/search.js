const defaults=clone(search)
function favorites(){
  if(!connectedWorkspace) return workspace();
  return title('즐겨찾기','별표를 표시한 과제, 업무, 분석 활동은 내 계정에 저장됩니다.',
    B('기간별 이력 보기','go(9)','btn') +
    B('전체 업무','go(3)','btn')) +
    '<label class="search">'+ic('search')+'<input id="favoriteQuery" type="search" aria-label="즐겨찾기 검색" placeholder="과제, 업무명, 담당자, 활동 내용 검색" oninput="showWorkspaceTasks()"></label>'+
    '<section id="workspaceTasks" class="stack tightStack" aria-live="polite"></section>' + savedView();
}

function recentSearch(days) {
  search.start = days ? day(today,1-days) : '';
  search.end = days ? today : '';
  render();
}

function explore(){
  const s=search;
  const basis=s.basis || 'activity'
  const catalog=connectedWorkspace && ['task','kpi'].includes(basis)
  const fields=[
    ['unit','호기','E1, E2'],['recipe','Recipe','예: A'],['step','Step','10, 15'],
    ['sensor','Sensor','RF Power'],['pm','PM','예: PM1'],
    ...(connectedWorkspace ? [['category','설비 분류','예: H'],['equipment','설비명','예: ETCH'],['layer','Layer','예: M1']] : []),
    ...(catalog ? [] : [...(connectedWorkspace ? [['period','분석 대상 기간','예: 12/01 ~ 12/10'],['equipmentStatus','설비 상태','예: Spec Out']] : []),['start','시작일'],['end','종료일']])
  ];
  const filters=fields.map(([key,label,hint])=>
    '<label>'+label+'<input class="mono" type="'+(hint?'text':'date')+'" value="'+esc(s[key] || '')+'" '+
    (hint?'placeholder="'+esc(hint)+'" ':'')+'oninput="search.'+key+'=this.value;results()"></label>'
  ).join('');
  const comparison=catalog ? '' : connectedWorkspace ? liveCompareButton() :
    B(ic('compare')+'비교 <span id="cnt">'+pick.size+'</span>','compare()','pri');
  const panel=connectedWorkspace ? approvedPanel() + (basis==='all' ?
    '<div id="relatedDefaults" class="stack" aria-live="polite"></div>' : '') :
    '<div class="between"><h2 id="found"></h2>'+seg(['활동별','업무별'],+groups,'groups=!!@;render()')+
    '</div><div id="matches"></div>';
  return '<div class="strip searchPanel"><div class="stack tightStack"><div class="between"><div><h1>분석 이력 탐색</h1>'+
    '<small>날짜를 몰라도 조건 일부만으로 과거 확정 기록과 Excel 이관 기록을 찾습니다. 쉼표로 구분하면 모두 포함한 기록만 표시합니다.</small></div><div class="row">'+
    B('초기화','search=clone(defaults);pick.clear();render()','btn')+B('검색 저장','saveQuery()','btn')+comparison+'</div></div>'+
    '<div class="searchFilters">'+filters+(catalog ? '' : '<label>분석 유형<select onchange="search.mode=+this.value;results()">'+
    '<option value="-1">모든 유형</option>'+opts(modes,s.mode)+'</select></label>')+
    (connectedWorkspace ? '<label>검색 기준<select aria-label="검색 기준" onchange="search.basis=this.value;render()">'+
       [['all','통합 검색'],['activity','실제 분석 활동'],['kpi','KPI 기본 조건'],['task','업무 기본 조건']].map(([key,label])=>
       '<option value="'+key+'" '+(basis===key?'selected':'')+'>'+label+'</option>').join('')+'</select></label>' : '') +'</div>'+
    '<div class="between"><div class="row">'+(catalog ? '' : '<small>검색어 범위</small>'+seg(['전체','적용 조건','결과'],s.scope,'search.scope=@;render()'))+
    (catalog ? '' : [0,7,30].map(days=>B(days?'최근 '+days+'일':'전체 기간','recentSearch('+days+')','btn compact')).join(''))+
    '</div><div class="row"><small>추천 검색</small>'+
    ['RF Power','Pressure','Step 15'].map(n=>B(n,"search.q='"+n+"';render()",'chip line mono')).join('')+
    (catalog?'':connectedWorkspace?B('선택 해제','clearComparison()','link'):B('선택 해제','pick.clear();results()','link'))+
    '</div></div></div></div>'+panel;
}
function matches(o){let s=search,c=o.c,low=v=>v.trim().toLowerCase()
if(s.start&&o.d<s.start||s.end&&o.d>s.end||s.mode>=0&&c?.mode!=s.mode||s.scope===1&&!c)return false
if(![s.unit,s.recipe,s.pm,s.step,s.sensor].every((x,i)=>matchesCondition(c,i,x)))return false
let r=o.result+' '+o.memo,cond=c?conditionText(c):'',txt=s.scope===1?cond:s.scope===2?r:[name(o.t),kpis[T[o.t].k],o.what,r,o.method,o.who,cond].join(' ')
return low(s.q).split(/\s+/).every(y=>low(txt).includes(y))}
function results(){if(connectedWorkspace)return searchApproved();let a=L.filter(matches);$('#cnt').textContent=pick.size;$('#found').textContent='일치 활동 '+a.length+'건'
let item=o=>`<div class="flex"><input type="checkbox" aria-label="비교 선택" ${pick.has(o.id)?'checked':''} onchange="check(pick,'${o.id}',this.checked);document.querySelector('#cnt').textContent=pick.size"><section style="flex:1">${logRow(o)}</section>${I('right',"showLog('"+o.id+"')",'기록 보기')}</div>`
$('#matches').innerHTML='<div class="panel">'+(!a.length?empty('조건에 맞는 기록이 없어요. 검색어를 줄여 보세요.'):groups?[...new Set(a.map(x=>x.t))].map(t=>'<details open class="sp"><summary>'+esc(name(t))+' · '+a.filter(o=>o.t==t).length+'건</summary>'+a.filter(o=>o.t==t).map(item).join('')+'</details>').join(''):a.map(item).join(''))+'</div>'}
function saveQuery(){modal('검색 저장','<label>검색 이름<input id="qn" value="'+esc(search.q)+'"></label>',B('즐겨찾기에 저장','keepQuery()','pri'))}
function keepQuery(){let n=$('#qn').value.trim();if(!n)return $('#err').textContent='이름을 입력하세요.';db.saved.push({n,s:clone(search)});save();dlg.close();msg('즐겨찾기에 저장했어요.')}
function savedView(){return '<section class="panel stack tightStack"><div><h2>저장한 검색</h2><small>이 브라우저에 저장된 검색 조건입니다.</small></div><div class="row">'+(db.saved.map((x,i)=>B(esc(x.n),'search=clone(db.saved['+i+'].s);go(4)','btn')).join('')||'<small>분석 탐색에서 자주 쓰는 조건을 저장하세요.</small>')+'</div></section>'}
function compare(diff=false){let a=L.filter(x=>pick.has(x.id));if(a.length<2)return msg('비교할 활동을 두 건 이상 선택하세요.')
let rows=['업무','유형',...fields,'분석 방법','결과','메모'].map((n,i)=>{let vs=a.map(o=>[name(o.t),o.c?modes[o.c.mode]:'—',...fields.map((f,j)=>value(o.c,j)),o.method,o.result,o.memo][i]||'—'),changed=new Set(vs).size>1;return diff&&!changed?'':`<tr class="${changed?'changed':''}"><th>${n}</th>${vs.map(v=>'<td>'+esc(v)+'</td>').join('')}</tr>`}).join('')
modal('분석 이력 비교 · '+a.length+'건','<label class="top"><input type="checkbox" '+(diff?'checked':'')+' onchange="compare(this.checked)"> 차이점만 표시</label><div class="scroll sp"><table class="compare"><tr><th>기록일</th>'+a.map(x=>'<th>'+x.d+'</th>').join('')+'</tr>'+rows+'</table></div>'+(!rows?empty('비교 항목이 동일합니다.'):'')+empty('강조된 행은 값이 달라요. 수치 해석 전에 기간, 단위와 전처리 방법을 확인하세요.'));dlg.style.width='min(940px,96vw)'}
dlg.addEventListener('close',()=>dlg.style.width='')

function searchRelatedDefaults(){
  const root=$('#relatedDefaults')
  if(!root) return
  root.replaceChildren()
  if(search.scope===2 || search.mode>=0 || search.start || search.end || search.period || search.equipmentStatus) return
  if(!search.q.trim() && !defaultSearchKeys.some(key=>search[key]?.trim())) return
  root.innerHTML='<p class="muted">현재 등록된 기본 조건입니다. Daily가 없는 항목도 포함하며 저장된 기록과 별도로 표시합니다.</p>'
  for(const basis of ['task','kpi']){
    const section=document.createElement('section')
    section.className='panel stack tightStack'
    root.append(section)
    searchDefaults(section,basis)
  }
}

const defaultSearchKeys=['unit','recipe','pm','step','sensor','category','equipment','layer']
async function searchDefaults(panel=$('#approvedPanel'),basis=search.basis){
  if(!panel) return
  const request=approvedRequest
  const isKpi=basis==='kpi'
  panel.textContent='기본 조건을 찾고 있어요…'
  try {
    const rows=await (isKpi ? workspaceApi.kpis() : workspaceApi.tasks())
    if(!panel.isConnected || request!==approvedRequest) return
    const terms=search.q.trim().toLowerCase().split(/\s+/)
    const hits=rows.filter(inArea).filter(row=>{
      const c=defaultsForTask(row)
      const text=[row.title,row.area,row.kpi_title,'#'+(row.no||row.kpi_no||''),...Object.values(row.effective)].join(' ').toLowerCase()
      return terms.every(t=>text.includes(t)) && defaultSearchKeys.every((key,i)=>matchesCondition(c,i,search[key]))
    })
    panel.innerHTML='<h2>'+(isKpi?'KPI':'업무')+' 기본 조건 · '+hits.length+'건</h2><p class="muted">현재 등록된 조건입니다.</p>'
    if(!hits.length) panel.innerHTML+=empty('조건과 일치하는 항목이 없어요.')
    else appendPages(panel,hits,items=>items.map(row=>'<article class="defaultHit"><div class="between"><div class="row">'+chip((row.no || row.kpi_no) && '#'+(row.no||row.kpi_no),'mono blue')+chip(row.area)+'<b>'+marked(row.title)+'</b></div>'+
      B((isKpi ? 'KPI' : '업무')+' 상세 '+ic('arrow'),isKpi ? 'openManagedKpi('+JSON.stringify(row.no)+')' : 'openTaskPage('+Number(row.id)+')','link')+'</div>'+
      (defaultSummary(row)||'<small>등록된 조건 없음</small>')+'</article>').join(''),20)
  } catch {
    if(request===approvedRequest)panel.textContent='기본 조건을 불러오지 못했어요.'
  }
}

function itemStar(kind,item) {
  const id = kind === 'kpi' ? item.no : item.activity_id;
  const label = (kind === 'kpi' ? 'KPI' : '활동') + (item.favorite ? ' 즐겨찾기 해제' : ' 즐겨찾기 추가');
  const action = 'changeStar(this,' + JSON.stringify(kind) + ',' + JSON.stringify(id) + ')';
  return '<button type="button" class="favoriteToggle" title="'+label+'" aria-label="'+label+
    '" aria-pressed="'+Boolean(item.favorite)+'" onclick="'+esc(action)+'">'+ic('star')+'</button>';
}

async function changeStar(button,kind,id) {
  const item = kind==='kpi' ? managedKpis.find(k=>k.no===id) : approvedRows.find(r=>r.activity_id===id);
  if (!item || button.disabled) return;
  button.disabled = true;
  try {
    const result = await workspaceApi.personal({kind,id,favorite:!item.favorite});
    item.favorite = result.favorite;
    if (button.isConnected) button.outerHTML = itemStar(kind,item);
    if (page===5) showWorkspaceTasks();
    msg(result.favorite ? '즐겨찾기에 추가했어요.' : '즐겨찾기에서 해제했어요.');
  } catch (err) {
    button.disabled = false;
    msg(err.message);
  }
}

function showFavorites(panel) {
  const term = $('#favoriteQuery').value.trim().toLowerCase();
  const tasks = workspaceTasks.filter(t=>t.favorite);
  const kpis = managedKpis.filter(k=>k.favorite);
  const records = approvedRows.filter(r=>r.favorite);
  const counts = [kpis.length+tasks.length+records.length,kpis.length,tasks.length,records.length];
  panel.innerHTML = '<div class="row">'+seg(['전체','KPI 과제','업무','분석 활동'].map((s,i)=>s+' ('+counts[i]+')'),tab,'tab=@;showWorkspaceTasks()')+'</div>';
  const includes = values => values.join(' ').toLowerCase().includes(term);
  const section = (n,label,rows,draw) => {
    if (tab && tab!==n) return;
    const block = document.createElement('section');
    block.className = 'stack tightStack';
    block.innerHTML = '<h2>즐겨찾는 '+label+' · '+counts[n]+'건</h2>';
    panel.append(block);
    if (rows.length) appendPages(block,rows,draw);
    else block.insertAdjacentHTML('beforeend',empty(term?'검색 결과가 없어요.':label+' 옆 별표를 눌러 추가하세요.'));
  };
  section(1,'KPI',kpis.filter(k=>includes([k.no,k.title,k.area,k.assignee])),rows=>rows.map(k=>
    '<article class="panel row">'+itemStar('kpi',k)+chip('#'+k.no)+chip(k.area)+
    B(esc(k.title),'openManagedKpi('+JSON.stringify(k.no)+')','name')+
    '<small>하위 업무 '+k.tasks.length+'건 · 완료 '+kpiProgress(k).done+'건</small></article>').join(''));
  section(2,'업무',tasks.filter(t=>includes([t.title,t.area,t.assignee,'#'+t.kpi_no,t.kpi_title])),favoriteList);
  section(3,'분석 활동',records.filter(r=>includes([r.task,r.body,r.result,r.author,r.work_date,r.kpi_no])),rows=>rows.map(approvedEntry).join(''));
}
