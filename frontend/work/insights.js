const Insights = (()=>{
  const headings = {
    15:['분석 지식 라이브러리','확정된 분석에서 찾은 원인과 해결 방법을 업무 영역별로 공유합니다.'],
    16:['업무 캘린더','업무 시작과 마감, KPI 목표 기한, 확정된 활동을 날짜별로 확인합니다.'],
    17:['팀장 대시보드','담당자별 업무량과 기한이 지난 항목, 진행 중인 KPI의 업무 완료율을 확인합니다.']
  };
  let selected='', mine=false, category='', query='', tag='', limit=12;
  let cases=[], data, events, request=0;
  const $view=()=>$('#insightView');
  const buttons=(labels,active,fn)=>labels.map(([value,label])=>B(label,`Insights.${fn}(${JSON.stringify(value)})`,active===value?'on':'')).join('');
  const tags=row=>row.tags.split(/[,，#]/).map(s=>s.trim()).filter(Boolean);
  const openTask=id=>`openTaskPage(${Number(id)})`;
  const openKpi=no=>`openManagedKpi(${JSON.stringify(no)})`;
  const delayed=t=>!t.closed_on && t.status!=='완료' && t.expected_end_on && t.expected_end_on<today;
  function screen(){
    const [heading,caption]=headings[page];
    const action=page===15 && !readOnly?B(ic('plus')+'확정 기록에서 등록','Insights.pick()','pri'):'';
    return title(heading,caption,action+B('새로고침','Insights.load()','btn'))+
      '<div id="insightView" class="stack"><p class="muted">자료를 불러오는 중…</p></div>';
  }

  async function load(){
    const box=$view(), n=++request;
    if(!box) return;
    if(!selected) selected=today;
    box.setAttribute('aria-busy','true');
    try {
      const rows=await teamRequest(({15:'knowledge-list',16:'calendar-month',17:'leader-summary'})[page],
        {area:filterArea,month:selected.slice(0,7)});
      if(!box.isConnected || request!==n) return;
      if(page===15){cases=rows;library();}
      if(page===16){data=rows;calendar();}
      if(page===17){data=rows;leader();}
    } catch(error){
      if(n===request) box.innerHTML=empty(esc(error.message))+B('다시 시도','Insights.load()','btn');
    } finally {if(n===request) box.removeAttribute('aria-busy');}
  }

  function library(){
    const all=[...new Set(cases.flatMap(tags))].sort();
    if(!all.includes(tag)) tag='';
    $view().innerHTML=`<section class="panel row insightFilters"><label class="search grow">${ic('search')}
      <input type="search" aria-label="지식 검색" value="${esc(query)}" placeholder="업무명, 원인, 해결 방법, 분석 조건 검색" oninput="Insights.search(this.value)"></label>
      <select aria-label="태그 필터" onchange="Insights.setTag(this.value)"><option value="">모든 태그</option>${all.map(t=>`<option ${tag===t?'selected':''}>${esc(t)}</option>`).join('')}</select>
      ${B('초기화','Insights.reset()','btn')}</section><div id="caseResults" class="stack"></div>`;
    drawCases();
  }
  function drawCases(){
    const found=cases.filter(r=>(!tag||tags(r).includes(tag)) && [r.title,r.name,r.cause,r.solution,r.task,r.tags,r.area,r.kpi_no,JSON.stringify(r.conditions)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
    $('#caseResults').innerHTML=`<div class="between"><h2>공유 사례 <span class="count">${found.length}건</span></h2><small>최근 수정 순</small></div>`+
      (found.length?`<div class="knowledgeGrid">${found.slice(0,limit).map(r=>`<article class="panel stack tightStack">
        <div class="between"><div class="row">${chip(r.area,'blue')}${chip(r.kpi_no?'#'+r.kpi_no:'일반 업무')}${r.source_version!==r.current_version?chip('원문 변경','amber'):''}</div><small>${esc(r.day)}</small></div>
        <h2>${B(esc(r.title),`Insights.detail(${r.source})`,'name')}</h2>
        <p class="caseExcerpt">${esc(r.solution)}</p><div class="row">${tags(r).map(t=>B('#'+esc(t),`Insights.setTag(${JSON.stringify(t)})`,'chip blue wrapText')).join('')}</div>
        <footer class="between"><small>${esc(r.name)} · ${esc(r.task)}</small>${B('사례 보기 '+ic('right'),`Insights.detail(${r.source})`,'link')}</footer></article>`).join('')}</div>`:
        empty(cases.length?'검색 조건에 맞는 사례가 없어요.':'아직 공유한 사례가 없어요. 확정 기록에서 분석 원인과 해결 방법을 등록할 수 있습니다.'))+
      (found.length>limit?B('더 보기','Insights.more()','btn'):'');
  }
  function detail(id){
    const r=cases.find(c=>c.source===id);
    if(!r) return;
    const conditions=r.conditions.map(item=>Object.entries(item).filter(([,v])=>v).map(([k,v])=>k+' · '+v).join(' / ')).filter(Boolean);
    modal(esc(r.title),`<small>${esc(r.area)} · ${esc(r.day)} · ${esc(r.task)} · 등록 ${esc(r.name)}</small>
      ${r.current_version!==r.source_version?'<p class="notice">등록 후 원문이 바뀌었어요. 최신 원문을 확인하세요.</p>':''}
      <div class="box"><small>원인</small><p class="note">${esc(r.cause)}</p></div>
      <div class="box caseSolution"><small>해결 방법</small><p class="note">${esc(r.solution)}</p></div>
      ${conditions.length?`<h3>현재 분석 조건</h3><p class="note">${esc(conditions.join('\n'))}</p>`:''}
      <div class="row">${tags(r).map(t=>chip('#'+t,'blue wrapText')).join('')}</div>`,
      B('업무 상세',openTask(r.task_id),'btn')+B('확정 원문',`Insights.source(${id})`,'btn')+(r.editable?B('사례 수정',`Insights.edit(${id})`,'pri'):''));
  }

  async function source(id){
    try{
      const row=await teamRequest('knowledge-source',{source:id});
      approvedRows=[row,...approvedRows.filter(r=>r.activity_id!==id)];
      openApproved(id);
    }catch(e){msg(e.message);}
  }
  function pick(){
    modal('확정 기록에서 등록',`<input type="search" id="sourceQuery" aria-label="확정 기록 검색" placeholder="업무명이나 수행 내용 검색" oninput="Insights.find(1)"><div id="sourceMatches" class="stack"></div>`);
    find(1);
  }
  let findId=0;
  async function find(num){
    const target=$('#sourceMatches'), seq=++findId;
    try{
      const found=await workspaceApi.historyPage({q:$('#sourceQuery').value.trim(),page:num,filterArea});
      if(!target.isConnected || seq!==findId) return;
      const available=found.rows.filter(r=>r.task_id && (r.can_edit || account.role==='관리자'));
      target.innerHTML='<small>업무 참여자 또는 관리자가 등록할 수 있어요. 기록 하나에 사례 하나를 연결합니다.</small>'+
        (available.map(r=>B(`<small>${esc(r.work_date+' · '+r.task)}</small><span>${esc(r.body.slice(0,110))}</span>`,`Insights.edit(${r.activity_id})`,'box sourcePick')).join('')||empty('이 페이지에 등록 가능한 기록이 없어요.'))+
        `<div class="between">${num>1?B('이전',`Insights.find(${num-1})`,'btn'):''}<small>${num}페이지</small>${num*found.size<found.total?B('다음',`Insights.find(${num+1})`,'btn'):''}</div>`;
    }catch(e){target.textContent=e.message;}
  }

  async function edit(id){
    try {
      const r=await teamRequest('knowledge-source',{source:id});
      const item=(await teamRequest('knowledge-list',{area:r.area})).find(entry=>entry.source===id);
      if(item&&!item.editable){modal('이미 등록된 사례',`<p>${esc(item.title)} · ${esc(item.name)}님이 등록한 사례입니다.</p>`,B('라이브러리 열기','go(15)','pri'));return;}
      modal(item?'지식 사례 수정':'지식 사례 등록',`<div class="box"><small>${esc(r.work_date+' · '+r.task)}</small><p class="note">${esc(r.body)}</p><p class="note">${esc([r.observation,r.result].filter(Boolean).join('\n'))}</p></div>
        <form id="knowledgeForm" class="stack tightStack">
        ${formField('사례 제목','title',item?.title||r.task.slice(0,160),{required:true,max:160})}
        ${formField('분석 원인','cause',item?.cause||'',{multiline:true,required:true,max:3000})}
        ${formField('해결 방법','solution',item?.solution||String(r.result||'').slice(0,3000),{multiline:true,required:true,max:3000})}
        ${formField('태그','tags',item?.tags||'',{hint:'쉼표로 구분 · 예) RF, 산포',max:240})}
        <small>${esc(r.area)} 영역에 공유됩니다. 확정 원문은 유지됩니다.</small></form>`,
        '<button type="submit" form="knowledgeForm" class="pri">사례 저장</button>');
      $('#knowledgeForm').onsubmit=async ev=>{
        ev.preventDefault();
        const button=ev.submitter||dlg.querySelector('[form=knowledgeForm]');
        if(button.disabled) return;
        button.disabled=true;
        try{
          await teamRequest('knowledge-save',{source:id,source_version:r.version,version:item?.version||0,...Object.fromEntries(new FormData(ev.target))});
          query=tag='';limit=12;
          if(filterArea && filterArea!==r.area) filterArea='';
          go(15);msg('지식 사례를 저장했어요.');
        }catch(e){if(button.isConnected) $('#err').textContent=e.message;}
        finally{button.disabled=false;}
      };
    }catch(e){if(dlg.open) $('#err').textContent=e.message;else msg(e.message);}
  }
  function calendar(){
    const month=selected.slice(0,7), start=month+'-01';
    const end=day(day(start,32).slice(0,8)+'01',-1);
    const pad=(new Date(start).getUTCDay()+6)%7;
    events=new Map();
    function put(d,type,label,owner,action,late=false){
      if(!d?.startsWith(month) || (mine && owner!==workspaceActor()) || (category && category!==type))return;
      if(!events.has(d)) events.set(d,[]);
      events.get(d).push({type,label,owner,action,late});
    }
    for(const k of data.kpis) put(k.due_on,'KPI',k.title,k.assignee,openKpi(k.no),!k.closed_on&&k.due_on<today);
    for(const t of data.tasks){
      put(t.expected_end_on,'마감',t.title,t.assignee,openTask(t.id),delayed(t));
      put(t.start_on,'시작',t.title,t.assignee,openTask(t.id));
    }
    for(const r of data.records) put(r.day,'Daily',r.title,r.author,`Insights.source(${r.source})`);
    const cells=Array.from({length:Math.ceil((pad+Number(end.slice(-2)))/7)*7},(_,i)=>{
      const d=day(start,i-pad);
      if(d<start||d>end)return '<div class="otherMonth"></div>';
      const entries=events.get(d)||[];
      const preview=entries.slice(0,2).map(e=>`<span class="calLine ${eventClass(e)}">${esc(e.type+' · '+e.label)}</span>`).join('');
      return `<button class="calCell ${d===today?'isToday':''}" aria-pressed="${d===selected}" aria-label="${d} 일정 ${entries.length}건" onclick="Insights.select('${d}')">
        <b>${Number(d.slice(-2))}</b>${preview}${entries.length>2?`<small>+${entries.length-2}건</small>`:''}</button>`;
    }).join('');
    $view().innerHTML=`<div class="between panel monthBar">
      <div class="row">${B('‹','Insights.shift(-1)','btn','이전 달')}<input type="month" min="1900-01" max="9998-12" aria-label="조회 월" value="${month}" onchange="Insights.month(this.value)">${B('›','Insights.shift(1)','btn','다음 달')}${B('오늘','Insights.today()','btn')}</div>
      <div class="row"><div class="seg">${buttons([['','전체'],['KPI','KPI 기한'],['시작','업무 시작'],['마감','업무 마감'],['Daily','Daily']],category,'kind')}</div>
      <label class="checkLabel"><input type="checkbox" ${mine?'checked':''} onchange="Insights.mine(this.checked)">내 담당·작성만</label></div></div>
      <div class="split calendarLayout"><section class="panel calendarGrid">${[...'월화수목금토일'].map(d=>`<small>${d}</small>`).join('')}${cells}</section>
      <section class="panel stack tightStack" id="dayAgenda"><div class="between"><h2>${dateLabel(selected)}</h2>${chip((events.get(selected)||[]).length+'건','blue')}</div>
      ${(events.get(selected)||[]).map(e=>B(`<span class="row"><span class="chip ${eventClass(e)}">${esc(e.type)}</span>${e.late?chip('지연','red'):''}<small>${esc(e.owner||'미배정')}</small></span><strong>${esc(e.label)}</strong>`,e.action,'agendaItem')).join('')||empty('선택한 날짜에 해당하는 일정이 없어요.')}
      ${!readOnly&&selected<=today?B(ic('plus')+'이 날짜에 Daily 작성',`add(-1,'${selected}')`,'btn'):''}</section></div>`;
  }
  function eventClass(e){
    return e.late?'red':({'KPI':'violet','마감':'amber','시작':'blue','Daily':'green'})[e.type];
  }
  function month(value){
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)||value<'1900-01'||value>'9998-12')return;
    selected=value+'-01';load();
  }

  function leader(){
    const open=data.tasks.filter(t=>!t.closed_on && t.status!=='완료');
    const late=open.filter(delayed).sort((a,b)=>a.expected_end_on.localeCompare(b.expected_end_on));
    const projects=data.kpis.filter(k=>!k.closed_on);
    const lateKpi=projects.filter(k=>k.due_on&&k.due_on<today);
    const grouped=new Map(data.people.map(name=>[name,[]]));
    for(const t of open){
      const owner=t.assignee||'';
      if(!grouped.has(owner))grouped.set(owner,[]);
      grouped.get(owner).push(t);
    }
    const owners=[...grouped].sort((a,b)=>b[1].length-a[1].length||a[0].localeCompare(b[0],'ko'));
    const scale=Math.max(1,owners[0]?.[1].length||0);
    const states=['진행 중','대기','미착수'];
    const workload=owners.map(([name,rows])=>{
      const overdue=rows.filter(delayed).length;
      const counts=states.map(s=>rows.filter(t=>t.status===s).length);
      const bars=counts.map((n,i)=>`<span class="workState${i}" style="width:${n/scale*100}%"></span>`).join('');
      return B(`<strong>${esc(name||'미배정')}</strong><span class="workBar">${bars}</span><b>${rows.length}건</b>
        <span>${overdue?chip('지연 '+overdue,'red'):''}</span>`,`Insights.owner(${JSON.stringify(name)})`,'workRow',states.map((s,i)=>s+' '+counts[i]).join(' · '));
    }).join('');
    const totals=new Map();
    for(const task of data.tasks){
      const counter=totals.get(task.kpi_no)||{done:0,total:0};
      counter.total++; if(task.status==='완료')counter.done++;
      totals.set(task.kpi_no,counter);
    }
    const kpiRows=projects.map(k=>{
      const {done,total}=totals.get(k.no)||{done:0,total:0};
      const percent=total?Math.floor(done/total*100):0;
      return `<div class="projectMeter"><div class="between">${B(esc('#'+k.no+' · '+k.title),openKpi(k.no),'name')}<small>${esc(k.assignee||'미배정')} · ${esc(k.due_on||'기한 미정')}</small></div>
        <div class="row"><progress aria-label="${esc(k.title)} 완료율" value="${percent}" max="100"></progress><b>${total?percent+'% ('+done+'/'+total+')':'업무 없음'}</b></div></div>`;
    }).join('');
    const stats=[['미완료 업무',open.length,'list'],['지연 업무',late.length,'clock'],['진행 중 KPI',projects.length,'chart'],['기한 초과 KPI',lateKpi.length,'flag']];
    $view().innerHTML=`<div class="metrics">${stats.map(([label,n,icon])=>`<section class="metric"><span class="metricLabel">${label}${ic(icon)}</span><span class="metricValue"><strong>${n}건</strong></span></section>`).join('')}</div>
      <div class="split leaderLayout"><section class="panel stack tightStack"><div class="between"><h2>담당자별 업무량</h2>
        <div class="row">${states.map((s,i)=>`<small class="row"><i class="dot workState${i}"></i>${s}</small>`).join('')}</div></div>
        <small>주 담당자 기준 · 이름을 누르면 해당 업무를 확인할 수 있어요.</small>
        <div class="workList">${workload||empty('표시할 담당자가 없어요.')}</div></section>
      <section class="panel stack tightStack"><h2>기한 초과 항목</h2><div class="workList">
        ${lateKpi.map(k=>B(chip('KPI','violet')+esc(k.title)+`<small>${esc(k.due_on)}</small>`,openKpi(k.no),'lateRow')).join('')+
        late.map(t=>B(chip('업무','red')+esc(t.title)+`<small>${esc(t.assignee||'미배정')} · ${esc(t.expected_end_on)}</small>`,openTask(t.id),'lateRow')).join('')||empty('기한을 넘긴 항목이 없어요.')}</div></section></div>
      <section class="panel stack tightStack"><div class="between"><h2>KPI별 업무 완료율</h2><small>완료 업무 수 / 전체 하위 업무 수</small></div>
      <div class="knowledgeGrid">${kpiRows||empty('진행 중인 KPI가 없어요.')}</div></section>`;
  }
  function owner(name){
    const rows=data.tasks.filter(t=>!t.closed_on&&t.status!=='완료'&&(t.assignee||'')===name);
    modal(esc(name||'미배정')+' · 미완료 업무',rows.map(t=>B(`<div class="row">${taskStateLabel(t.status)}${delayed(t)?chip('지연','red'):''}
      <small>${esc(t.area)} · ${esc(t.expected_end_on||'기한 미정')}</small></div><strong>${esc(t.title)}</strong>`,openTask(t.id),'agendaItem')).join('')||empty('미완료 업무가 없어요.'));
  }
  return {page:screen,load,detail,source,pick,find,edit,owner,month,
    search(value){query=value;limit=12;drawCases();},
    setTag(value){tag=value;limit=12;library();},
    reset(){query=tag='';limit=12;library();},
    more(){limit+=12;drawCases();},
    select(value){selected=value;calendar();$view().querySelector('[aria-pressed=true]')?.focus({preventScroll:true});},
    today(){selected=today;load();},
    shift(n){month(day(selected.slice(0,8)+'01',n<0?-1:32).slice(0,7));},
    kind(value){category=value;calendar();},
    mine(value){mine=value;calendar();}
  };
})();
