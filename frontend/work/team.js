async function teamRequest(action, data) {
  const res = await workspaceApi.manage(action,data);
  const result = await res.json();
  if (!res.ok) throw Error(result.error || '요청을 처리하지 못했어요.');
  return result;
}

async function loadDiscussion(panel, data = {}) {
  try {
    const {rows,allowed,people} = await teamRequest('discussion',{id:Number(panel.dataset.discussion),...data});
    if (!panel.isConnected) return;
    panel.innerHTML = '<h2>업무 댓글 <small>'+rows.length+'건 · 영역 공개</small></h2>'+
      (allowed ? '<form class="stack slim"><textarea rows="2" maxlength="2000" aria-label="댓글 내용" required placeholder="업무에 관한 의견을 남겨 주세요"></textarea>'+
        '<div class="row"><select aria-label="멘션할 참여자"><option value="">멘션 없음</option>'+
        people.map(p=>'<option value="'+p.id+'">@'+esc(p.name)+'</option>').join('')+
        '</select><button class="pri">댓글 등록</button></div></form>' : '<small>참여자가 댓글을 작성할 수 있어요.</small>')+
      rows.map(r=>'<article class="box"><small>'+esc(r.name+' · '+r.created)+'</small><p class="note">'+
        (r.mention ? '<b class="blue">@'+esc(r.mention)+'</b> ' : '')+esc(r.body)+'</p></article>').join('');
    const form = panel.querySelector('form');
    if (form) form.onsubmit = async event=>{
      event.preventDefault();
      const button = form.querySelector('button');
      if (button.disabled) return;
      button.disabled = true;
      await loadDiscussion(panel,{body:form.querySelector('textarea').value,mention:Number(form.querySelector('select').value)||null});
      button.disabled = false;
    };
  } catch (error) {
    if (data.body !== undefined) msg(error.message);
    else panel.innerHTML = empty('댓글을 불러오지 못했어요.')+B('다시 시도','loadDiscussion(this.parentElement)','btn');
  }
}

async function loadTrend(panel) {
  try {
    const rows = await teamRequest('progress-trend',{no:panel.dataset.trend});
    const end = new Date(localWorkDate().slice(0,7)+'-01');
    const months = Array.from({length:6},(_,i)=>new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()-5+i,1)).toISOString().slice(0,7));
    panel.innerHTML = '<h2>월별 업무 완료율</h2><small>월별 마지막 집계 · 완료 업무 / 전체 업무</small>'+
      months.map(month=>{
        const row = rows.find(r=>r.month===month);
        const rate = row?.total ? Math.floor(100*row.done/row.total) : null;
        return '<div class="dailyMeter bare"><small>'+month+'</small><progress aria-label="'+month+' 완료율" max="100" value="'+(rate||0)+'"></progress>'+
          '<span class="mono">'+(rate===null ? (row?'업무 없음':'기록 없음') : rate+'% ('+row.done+'/'+row.total+')')+'</span></div>';
      }).join('');
  } catch { panel.innerHTML = empty('완료율을 불러오지 못했어요.')+B('다시 시도','loadTrend(this.parentElement)','btn'); }
}

function deadlineList(tasks,kpis) {
  const date = localWorkDate();
  const rows = [
    ...tasks.filter(myTask).map(t=>[t.expected_end_on,'업무 · '+t.title,'openTaskPage('+t.id+')']),
    ...kpis.filter(k=>!k.closed_on && k.assignee===workspaceActor()).map(k=>[k.due_on,'KPI · '+k.title,'openManagedKpi('+JSON.stringify(k.no)+')'])
  ].filter(([due])=>due && due<=day(date,3)).sort((a,b)=>a[0].localeCompare(b[0]));
  if (!rows.length) return '<small>3일 이내 마감되거나 지연된 담당 항목이 없어요.</small>';
  const links = rows.map(([due,label,action])=>{
    const diff = (Date.parse(due)-Date.parse(date))/86400000;
    return B('<b class="chip '+(diff<=0?'red':'blue')+'">'+(diff<0 ? -diff+'일 지연' : diff===0 ? '오늘 마감' : 'D-'+diff)+'</b><span class="grow">'+esc(label)+'</span><small class="mono">'+esc(due)+'</small>',action,'deadlineRow wrapText');
  });
  return '<div class="stack slim">'+links.slice(0,3).join('')+(links.length>3?'<details><summary>마감 알림 '+(links.length-3)+'건 더 보기</summary>'+links.slice(3).join('')+'</details>':'')+'</div>';
}

async function refreshInbox(tasks=workspaceTasks,kpis=managedKpis,data={}) {
  const panel = $('#teamInbox');
  if (!panel) return;
  const due = deadlineList(tasks,kpis);
  try {
    const {hour,mentions,reports} = await teamRequest('inbox',data);
    if (!panel.isConnected) return;
    const reportLinks = reports.map(r=>B((r.seen?'':'새 도착 · ')+'주간보고서 '+r.start+' ~ '+day(r.start,6),
      'openDelivery(this,"'+r.start+'")','link'));
    panel.innerHTML = '<div class="row"><h2 class="grow">내 알림</h2>'+
      B(hour===null?'주간보고서 예약':'매주 월요일 '+hour+'시 수신','scheduleReport('+hour+')','btn')+'</div>'+due+
      mentions.filter(inArea).map(m=>B(esc('@'+workspaceActor()+' · '+m.name+'님이 언급 · '+m.title+' · '+m.created),
        'visitMention('+m.id+','+m.task_id+')','link wrapText')).join('')+
      (reportLinks[0]||'')+(reportLinks.length>1?'<details><summary>이전 주간보고서</summary><div class="stack">'+reportLinks.slice(1).join('')+'</div></details>':'');
  } catch { panel.innerHTML=due+B('알림함 다시 불러오기','refreshInbox()','btn'); }
}

async function visitMention(id,task) {
  try { await teamRequest('inbox',{read:id}); } catch { msg('읽음 상태를 저장하지 못했어요.'); }
  openTaskPage(task);
}

async function openDelivery(button,start) {
  await weeklyReport(button,{start});
  if (dlg.open) refreshInbox(workspaceTasks,managedKpis,{start});
}

function scheduleReport(hour) {
  modal('주간보고서 예약','<div class="stack"><p>매주 월요일, 지난 월요일부터 일요일까지의 보고서 링크를 내 알림함에 받습니다. 열 때 현재 권한으로 전체 영역의 최신 확정 기록을 집계합니다.</p>'+
    '<label>수신 시각<select id="deliveryHour"><option value="">예약 해제</option>'+
    Array.from({length:24},(_,i)=>'<option value="'+i+'" '+(i===(hour??9)?'selected':'')+'>월요일 '+i+'시</option>').join('')+
    '</select></label><small>PC 현지 시각 기준 · 서버가 꺼져 있었다면 다시 실행할 때 최근 한 주를 전달합니다. 이번 주 예약 시각이 지났다면 바로 전달합니다.</small></div>',
    B('예약 저장','saveSchedule(this)','pri'));
}

async function saveSchedule(button) {
  button.disabled=true;
  const value=$('#deliveryHour').value;
  try {
    await teamRequest('inbox',{hour:value===''?null:Number(value)});
    closeModal();
    refreshInbox();
  } catch (error) { $('#err').textContent=error.message; button.disabled=false; }
}

async function pollInbox() {
  const panel = document.querySelector('#teamInbox');
  if (!panel || document.visibilityState!=='visible' || dlg.open || panel.contains(document.activeElement)) return;
  try {
    const [tasks,kpis] = await Promise.all([workspaceApi.tasks(),workspaceApi.kpis()]);
    if (panel.isConnected && !dlg.open) await refreshInbox(tasks.filter(inArea),kpis.filter(inArea));
  } catch {
    if (panel.isConnected && !panel.querySelector('[role=status]')) {
      panel.insertAdjacentHTML('beforeend','<small role="status">알림 갱신 실패 · 1분 뒤 다시 시도합니다.</small>');
    }
  }
}
setInterval(pollInbox,60000);
document.addEventListener('visibilitychange',pollInbox);
