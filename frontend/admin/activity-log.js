function activityValue(value) {
  if(typeof value==='boolean') return value ? '활성' : '비활성';
  if(Array.isArray(value)) value=value.join(', ');
  return esc(value ?? '') || '—';
}

function activityItem(item) {
  const fields = Object.entries(item.changes);
  const diff = fields.length ? '<table><thead><tr><th>항목</th><th>변경 전</th><th>변경 후</th></tr></thead><tbody>' +
    fields.map(([key,[before,after]])=>'<tr><th>'+esc(key)+'</th><td>'+activityValue(before)+
      '</td><td>'+activityValue(after)+'</td></tr>').join('')+'</tbody></table>' : '';
  return '<details><summary><time>'+esc(item.stamp)+'</time><small>'+esc(item.kind)+'</small><span>'+
    esc(item.actor)+'</span><b>'+esc(item.action)+'</b><span>'+esc(item.target)+'</span></summary>'+
    '<div class="activityDetail"><p>'+esc(item.target)+'</p>'+diff+
    (item.reason ? '<p>사유 · '+esc(item.reason)+'</p>' : '')+'</div></details>';
}

function openActivityLog(){
  modal('활동 및 변경 이력',
    '<div id="activityLog" class="stack tightStack"><form class="logFilters">' +
    '<label>분류<select name="kind"><option value="">전체</option>'+
    ['계정','KPI','업무','Daily','Excel','백업'].map(k=>'<option>'+k+'</option>').join('')+'</select></label>'+
    '<label>작업자<input name="actor" placeholder="이름 전체"></label>'+
    '<label>시작일<input name="start" type="date"></label><label>종료일<input name="end" type="date"></label>'+
    '<label>검색<input type="search" name="q" placeholder="대상, 작업, 사유"></label>'+
    '<button class="pri" type="submit">조회</button><button class="btn" type="reset">초기화</button></form>'+
    '<div class="between"><b role="status"></b><small>PC 현지 시각 · 행을 눌러 상세 내용을 확인하세요.</small></div>'+
    '<div class="activityItems"></div><div class="row activityPages"></div></div>');
  dlg.style.width='min(1120px,96vw)';
  const panel=$('#activityLog'), form=panel.querySelector('form');
  const items=panel.querySelector('.activityItems'), pages=panel.querySelector('.activityPages');
  const status=panel.querySelector('[role=status]');
  let request=0, filters={};
  async function load(number){
    const token=++request;
    status.textContent='조회 중…';
    items.replaceChildren();
    pages.replaceChildren();
    try {
      const response=await workspaceApi.activityLog({...filters,page:number});
      const result=await response.json();
      if(token!==request || !panel.isConnected) return;
      if(!response.ok) throw Error(result.error);
      status.textContent='총 '+result.total+'건';
      items.innerHTML=result.rows.map(activityItem).join('') || empty('조건에 맞는 이력이 없습니다.');
      if(result.pages>1){
        pages.innerHTML='<button class="btn">이전</button><span>'+result.page+' / '+result.pages+'쪽</span><button class="btn">다음</button>';
        const [prev,next]=pages.querySelectorAll('button');
        prev.disabled=result.page===1;
        next.disabled=result.page===result.pages;
        prev.onclick=()=>load(result.page-1);
        next.onclick=()=>load(result.page+1);
      }
      items.scrollTop=0;
    } catch(error) {
      if(token===request) status.textContent=error.message || '이력을 불러오지 못했어요.';
    }
  }
  form.onsubmit=event=>{
    event.preventDefault();
    filters=Object.fromEntries(new FormData(form));
    load(1);
  };
  form.onreset=()=>{ filters={}; load(1); };
  load(1);
}
