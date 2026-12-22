let dailyTaskGroups = [];
let dailyTaskStatus = '';
let dailyTaskRequest = 0;

async function loadDailyTasks() {
  const request = ++dailyTaskRequest;
  try {
    const response = await workspaceApi.kpis();
    if (!response.ok) throw new Error();
    const groups = await response.json();
    if (request !== dailyTaskRequest) return;
    dailyTaskGroups = groups;
    dailyTaskStatus = '';
  } catch {
    if (request !== dailyTaskRequest) return;
    dailyTaskStatus = 'KPI 업무를 불러오지 못했어요.';
  }
  const status = $('#dailyTaskStatus');
  if (!status) return;
  status.textContent = dailyTaskStatus;
  for (const select of main.querySelectorAll('[data-draft-task]')) {
    const row = draft(select.dataset.draftTask);
    if (row) {
      select.innerHTML = dailyTaskOptions(row);
      const planLabel = select.closest('tr').querySelector('[data-plan]');
      if (planLabel) planLabel.textContent = currentTaskPlan(row) || '등록된 계획 없음';
    }
  }
}

function dailyTaskOptions(row) {
  const demo = opts(T.map(task => task.n), row.taskId ? -1 : row.t);
  const options = '<option value="-1">업무 선택</option>';
  if (!connectedWorkspace) return options + demo;
  const groups = dailyTaskGroups.filter(kpi => kpi.tasks.length).map(kpi =>
    '<optgroup label="' + esc('#' + kpi.no + ' · ' + kpi.title) + '">' +
    kpi.tasks.map(task => '<option value="db:' + task.id + '"' +
      (task.id === row.taskId ? ' selected' : '') + (task.can_edit === false || kpi.closed_on || task.status === '완료' ? ' disabled' : '') + '>' + esc(task.title) + (task.can_edit === false ? ' (조회 전용)' : task.status === '완료' || kpi.closed_on ? ' (종료)' : '') + '</option>').join('') + '</optgroup>'
  ).join('');
  const pending = row.taskId && !dailyTask(row) ?
    '<option selected value="db:' + Number(row.taskId) + '">' + esc(row.taskTitle || '선택한 KPI 업무') + '</option>' : '';
  return options + pending + groups;
}

function dailyTask(row) {
  for (const kpi of dailyTaskGroups) {
    const task = kpi.tasks.find(task => task.id === row.taskId);
    if (task) return {...task, closedOn:kpi.closed_on};
  }
  return null;
}

function draftTaskName(row) {
  return row.taskId ? dailyTask(row)?.title ?? row.taskTitle ?? 'KPI 업무' : name(row.t);
}

function selectDailyTask(id, selection) {
  const row = draft(id);
  const taskId = selection.startsWith('db:') ? Number(selection.slice(3)) : null;
  const demoIndex = taskId ? -1 : Number(selection);
  if (row.c && (row.taskId !== taskId || row.t !== demoIndex)) {
    row.c = null;
    msg('업무가 바뀌어 이전 분석 조건을 해제했어요.');
  }
  row.taskId = taskId;
  row.t = demoIndex;
  row.taskTitle = dailyTask(row)?.title || '';
  save();
  render();
}

function taskPlanKey(row) {
  return row.taskId ? 'db:' + row.taskId : row.t;
}

function currentTaskPlan(row) {
  return row.taskId ? dailyTask(row)?.next_plan || '' : T[row.t]?.next || '';
}
function resume(id){date=draft(id).d;go(1);let r=$('#r'+id);r.scrollIntoView({block:'center'});r.querySelector(draft(id).t<0&&!draft(id).taskId?'select':'textarea').focus()}
function add(t,d,c=null){let o=blank(t,d);if(connectedWorkspace){o.who=workspaceActor();o.members=o.who}o.c=c;db.drafts.unshift(o);save();resume(o.id)}
function repeatDaily(id) {
  const source = draft(id);
  const row = {...blank(source.t, source.d), taskId:source.taskId, taskTitle:draftTaskName(source),
    type:source.type, c:clone(source.c), method:source.method, members:source.members,
    who:connectedWorkspace ? workspaceActor() : source.who};
  db.drafts.unshift(row);
  save();
  resume(row.id);
}

async function previousDaily(id) {
  const row = draft(id);
  let history = [];
  if (row.taskId) {
    const task = row.taskId;
    try {
      const response = await workspaceApi.historyPage({task});
      if (!response.ok) throw Error();
      history = (await response.json()).rows;
      if(page!==1 || draft(id)!==row || row.taskId!==task || dlg.open) return;
    } catch { return msg('이전 기록을 불러오지 못했어요.'); }
  }
  const records = row.taskId ? history.filter(r => r.task_id === row.taskId &&
    r.work_date <= row.d && r.author === row.who).map(r => ({
      date:r.work_date, what:r.body, result:r.result, next:r.next_action, method:r.method, memo:r.memo, url:r.url
    })) : L.filter(r => r.t === row.t && r.d <= row.d && r.who === row.who).map(r => ({...r,date:r.d}));
  if (!records.length) return msg(row.taskId && approvedStatus || '선택한 날짜까지 이 업무에 직접 작성한 기록이 없어요.');
  modal('이전 기록 · ' + esc(draftTaskName(row)),
    '<label class="sp">내 기록<select id="previousRecord">' +
    records.map((r,i) => '<option value="' + i + '">' + esc(r.date + ' · ' + (r.what || '').slice(0,55)) + '</option>').join('') +
    '</select></label><p class="muted sp">선택한 항목만 빈칸에 채웁니다. 작성 중인 내용과 업무 계획은 유지됩니다.</p>' +
    '<div id="previousFields"></div>',
    B('취소','closeModal()','btn') + '<button class="pri" id="applyPrevious">빈칸에 적용</button>');
  const picker = $('#previousRecord');
  const apply = $('#applyPrevious');
  function preview() {
    const record = records[picker.selectedIndex];
    const items = [['what','수행 내용',record.what],['what','이전 계획 → 수행 내용',record.next],
      ['result','관찰 결과',record.result],['method','분석 방법',record.method],
      ['memo','결론 및 메모',record.memo],['url','근거 자료',record.url]].filter(([, ,v]) => v && v.trim());
    const panel = $('#previousFields');
    panel.innerHTML = items.map(([key,label,value],i) =>
      '<label class="reuseField"><input type="checkbox" value="' + i + '"' + (row[key] ? ' disabled' : '') +
      '><span><b>' + label + (row[key] ? ' · 작성 중' : '') + '</b><br>' + esc(value) + '</span></label>').join('');
    apply.disabled = true;
    panel.onchange = event => {
      const check = event.target;
      if (check.checked && items[check.value][0] === 'what') {
        for (const other of panel.querySelectorAll('input:checked')) {
          if (other !== check && items[other.value][0] === 'what') other.checked = false;
        }
      }
      apply.disabled = !panel.querySelector('input:checked');
    };
    apply.onclick = () => {
      for (const input of panel.querySelectorAll('input:checked')) {
        const [key,,value] = items[input.value];
        if (!row[key]) row[key] = value;
      }
      save();
      dlg.close();
      render();
      $('#r'+id).querySelector('textarea').focus();
    };
  }
  picker.onchange = preview;
  preview();
}
function update(id,k,v,refresh=false){let o=draft(id);if(k=='t'&&o.c&&o.t!=v){o.c=null;msg('업무가 바뀌어 이전 분석 조건을 해제했어요.')}o[k]=v;save();if(refresh)render()}
function changeDate(d){
  if(!d)return;
  date=d;
  render();
  if(connectedWorkspace) loadApproved();
  main.querySelector('.week .on')?.focus({preventScroll:true});
}
function jumpToSaved(){
  const panel = $('#approvedPanel');
  panel.focus({preventScroll:true});
  panel.scrollIntoView({block:'start'});
}
function chooseDraft(id, checked){
  check(chosen,id,checked);
  updateDraftSelection();
}
function updateDraftSelection(){
  const rows=db.drafts.filter(row=>row.d===date);
  const n=rows.filter(row=>chosen.has(row.id)).length;
  const all=main.querySelector('.entry thead input');
  all.checked=!!n && n===rows.length;
  all.disabled=!rows.length;
  all.indeterminate=n>0 && n<rows.length;
  $('#selectedCount').textContent=n+'건 선택';
  $('#saveChosen').disabled=!n;
}
function check(s,id,b){if(b)s.add(id);else s.delete(id)}
function daily(){let start=day(date,-((new Date(date).getUTCDay()+6)%7)),a=db.drafts.filter(o=>o.d===date),ls=L.filter(o=>o.d===date)
return title('Daily',readOnly ? '날짜를 선택해 저장된 기록을 확인하세요.' : '',(connectedWorkspace && !readOnly ? B('저장 기록 보기','jumpToSaved()','btn') : connectedWorkspace?'':B('새 업무','editTask(-1)','btn')) + B(ic('plus')+'기록 추가','add(-1,date)','pri'))+`<div class="row top">${I('left',"changeDate(day(date,-7))",'지난주','btn')}<input type="date" aria-label="업무일" value="${date}" onchange="changeDate(this.value)">${I('right',"changeDate(day(date,7))",'다음 주','btn')}${B('오늘','changeDate(today)','btn')}</div><div class="week">${Array.from({length:7},(_,i)=>{let d=day(start,i);return B(weekday(d)+' '+d.slice(8)+ '<small'+(connectedWorkspace?' data-record-day="'+d+'"':'')+'>'+(connectedWorkspace?'—':L.filter(o=>o.d===d).length+'건')+'</small>',"changeDate('"+d+"')",d==date?'on':'')}).join('')}</div>
<p class="muted" id="dailyTaskStatus" role="status">${esc(dailyTaskStatus)}</p><div class="between tools"><h2>개인 초안 <span class="num">${a.length}</span></h2><small>Tab 이동　·　Shift + Enter 줄바꿈　·　Ctrl + Enter 현재 행 저장 확인</small></div><div class="scroll sheetwrap"><table class="entry"><thead><tr><th><input type="checkbox" aria-label="전체 선택" onchange="selectAll(this.checked)" ${a.length&&a.every(o=>chosen.has(o.id))?'checked':''}></th><th>업무 / 유형</th><th>수행 내용 *</th><th>관찰 결과</th><th>다음 계획</th><th>상세</th></tr></thead><tbody>${a.map(entry).join('')}</tbody></table>${B(ic('plus')+'행 추가','add(-1,date)','link pad')}</div><footer><small id="counter"><b id="selectedCount">${a.filter(o=>chosen.has(o.id)).length}건 선택</b> · <span id="draftSaveStatus" data-failed="${!local || draftConflict}" role="status">${esc(draftSaveLabel())}</span> <button id="retryDraft" class="btn" onclick="save()" ${local || draftConflict ? 'hidden' : ''}>초안 저장 재시도</button></small><button id="saveChosen" class="pri" onclick="confirmShare()" ${a.some(o=>chosen.has(o.id))?'':'disabled'}>${connectedWorkspace ? '선택한 기록 저장' : '선택한 기록 공유 (데모)'}</button></footer>${connectedWorkspace ? (readOnly?'':'<small class="draftHint">개인 초안은 계정별로 DB에 자동 저장됩니다. 확정하면 참여자가 기록을 볼 수 있어요.</small>') + approvedPanel() : '<div class="panel top"><h2 id="sharedRecords" tabindex="-1">공유된 기록 · '+ls.length+'건</h2>'+ (ls.map(logRow).join('')||empty('아직 공유한 기록이 없어요.'))+'</div>'}`}
function entry(o){let id=o.id,action=k=>"update('"+id+"','"+k+"',",labels=[['수행 내용','관찰 결과'],['검증 내용','검증 결과'],['요청 데이터','확보 현황'],['논의 내용','결정 사항'],['공유 내용','피드백'],['조치 내용','조치 결과'],['업무 내용','특이 사항']][o.type]
return `<tr id="r${id}"><td><input type="checkbox" aria-label="저장할 행 선택" ${chosen.has(id)?'checked':''} onchange="chooseDraft('${id}',this.checked)"></td><td><select aria-label="업무" data-draft-task="${id}" onchange="selectDailyTask('${id}',this.value)">${dailyTaskOptions(o)}</select><select aria-label="활동 유형" onchange="${action('type')}+this.value,true)">${opts(types,o.type)}</select><div class="dailyReuse">${o.taskId || (!connectedWorkspace && o.t>=0) ? B('이전 기록',"previousDaily('"+id+"')",'link') : ''}${o.taskId || o.t>=0 ? B('같은 업무 추가',"repeatDaily('"+id+"')",'link','업무, 활동 유형, 분석 조건, 방법과 참여자를 유지한 새 행') : ''}</div></td>${['what','result'].map((k,i)=>`<td data-title="${labels[i]}"><textarea aria-label="${labels[i]}" rows="3" placeholder="${labels[i]}" oninput="${action(k)}this.value)">${esc(o[k])}</textarea></td>`).join('')}<td><select aria-label="계획 처리" onchange="${action('rule')}+this.value,true)">${opts(plan,o.rule)}</select>${o.rule===1?`<textarea aria-label="새 계획" oninput="${action('next')}this.value)">${esc(o.next)}</textarea>`:'<small data-plan>'+esc(currentTaskPlan(o)||'등록된 계획 없음')+'</small>'}</td><td>${connectedWorkspace ? B('행 저장',"confirmShare('"+id+"')",'btn saveRow','현재 행 저장 확인') : ''}${B(o.c?'조건 적용':'상세 설정',"configure('"+id+"')",o.c?'on':'btn')}${B('삭제',"discard('"+id+"')",'muted')}</td></tr>`}
function discard(id){modal('초안을 삭제할까요?',empty('이 행만 삭제됩니다.'),B('취소','dlg.close()','btn')+B('삭제',"db.drafts=db.drafts.filter(o=>o.id!='"+id+"');dlg.close();save();render()",'pri'))}
function selectAll(checked){
  for (const box of main.querySelectorAll('.entry tbody input[type=checkbox]')) {
    box.checked = checked;
    check(chosen, box.closest('tr').id.slice(1), checked);
  }
  updateDraftSelection();
}

function dailyError(row, selector, message){
  const field = $('#r' + row.id).querySelector(selector);
  field.setAttribute('aria-invalid','true');
  const error = document.createElement('small');
  error.id = 'dailyError';
  error.setAttribute('role','alert');
  error.textContent = message;
  field.setAttribute('aria-describedby',error.id);
  field.after(error);
  field.scrollIntoView({block:'center'});
  field.focus({preventScroll:true});
}

function clearDailyError(){
  const field = main.querySelector('[aria-describedby="dailyError"]');
  field?.removeAttribute('aria-invalid');
  field?.removeAttribute('aria-describedby');
  $('#dailyError')?.remove();
}
main.addEventListener('input', event => {
  if(event.target.getAttribute('aria-describedby')==='dailyError') clearDailyError();
});

let batch=[]
function confirmShare(id){
clearDailyError();
batch=db.drafts.filter(o=>o.d===date && (id ? o.id===id : chosen.has(o.id)));
if(!batch.length)return msg('저장할 행을 선택해 주세요.');
for (const row of batch) {
  const task = row.taskId ? dailyTask(row) : T[row.t];
  if(account && !task?.can_edit)
    return dailyError(row,'[data-draft-task]',dailyTaskStatus || '참여 중인 KPI 업무를 선택하세요.');
  if(!task) return dailyError(row,'[data-draft-task]','업무를 선택하세요.');
  if(row.taskId && (task.closedOn || task.status==='완료'))
    return dailyError(row,'[data-draft-task]','업무나 KPI를 재개한 뒤 저장하세요.');
  if(!row.what.trim()) return dailyError(row,'textarea','내용을 입력하세요.');
  if(row.rule===1 && !row.next.trim()) return dailyError(row,'textarea[aria-label="새 계획"]','새 계획을 입력하세요.');
}
let a=batch.filter(o=>o.rule)
if(new Set(a.map(taskPlanKey)).size<a.length)return msg('한 업무의 계획 변경은 한 행에서만 지정하세요.')
modal(batch.length+'건을 저장할까요?',empty(connectedWorkspace ? '선택한 기록을 로컬 SQLite에 저장합니다.' : '이 브라우저의 데모 기록에 저장합니다.')+batch.map(o=>`<div class="box"><b>${esc(draftTaskName(o))}</b><p>${esc(o.what)}</p><p>${esc(o.c?conditionText(o.c):'분석 조건 없음')} · ${plan[o.rule]} ${o.rule===1?esc(o.next):''}</p></div>`).join(''),B('돌아가기','dlg.close()','btn')+B(connectedWorkspace ? '저장 확정' : '공유 확정','publish()','pri'))}
let publishing = false;

async function publish() {
  if (publishing) return;
  const selected = batch.slice();
  const actions = dlg.querySelectorAll('footer button');

  publishing = true;
  for (const button of actions) button.disabled = true;
  try {
    const completed = await withDraftLock(async () => {
      if (connectedWorkspace) {
        // Keep the check, server submission and cleanup in the same critical section.
        await persistNow();
        if (selected.some(row => uncertainIds.has(row.id) ||
            draftBase.get(row.id)?.json !== JSON.stringify(row))) {
          $('#err').textContent = draftSaveLabel();
          return false;
        }
        const response = await workspaceApi.publish(dailyPayload(selected));
        if (!response.ok) {
          $('#err').textContent = (await response.json()).error || '저장하지 못했어요.';
          return false;
        }
      }
      await finishDrafts(selected);
      return true;
    });
    if (!completed) return;
  } catch {
    $('#err').textContent = '저장 결과를 확인하지 못했어요. 연결을 확인하고 다시 시도하세요.';
    return;
  } finally {
    publishing = false;
    for (const button of actions) button.disabled = false;
  }
  dlg.close();
  render();
  if (connectedWorkspace) await Promise.all([loadApproved(), loadDailyTasks()]);
  msg('Daily에 저장했어요.');
}

async function finishDrafts(selected) {
  for (const row of selected) {
    const task = T[row.t];
    if (task && row.rule) task.next = row.rule === 1 ? row.next : '';
    task?.changes.unshift(row.d + ' · 분석자 A · 기록 추가 · ' + plan[row.rule]);
    if (!connectedWorkspace) {
      row.next = task.next;
      L.unshift(row);
    }
    chosen.delete(row.id);
    draftBase.delete(row.id);
  }
  db.drafts = db.drafts.filter(row => !selected.includes(row));
  L.sort((a,b) => b.d.localeCompare(a.d));
  await persistNow();
}
const value=(c,i)=>!c?'—':c.mode&&c.a[i]!=c.b[i]?c.a[i]+' / '+c.b[i]:c.a[i],conditionText=c=>c?[modes[c.mode],value(c,0),value(c,1),value(c,2),'Step '+value(c,3),value(c,4)].join(' · '):'조건 없음'
let temp,prior,editing=false
function configure(id){editing=true;temp=clone(draft(id));prior=!temp.taskId && L.find(o=>o.t===temp.t&&o.d<=temp.d&&o.c);config()}
function config(){let o=temp,c=o.c
modal('상세 설정 · '+esc(draftTaskName(o)),`<div class="between top"><h3>분석 조건</h3><div class="row">${prior?B('이전 조건 가져오기','temp.c=clone(prior.c);config()','btn'):''}${B(c?'조건 제거':'조건 추가',c?'temp.c=null;config()':"temp.c={mode:0,a:Array(5).fill(''),b:Array(5).fill('')};config()",'btn')}</div></div>`+(c?`<div class="box">${seg(modes,c.mode,"temp.c.mode=@;temp.c.b=[...temp.c.a];config()","row")}<div class="scroll sp"><table><tr><th>항목</th><th>대상 A</th>${c.mode?'<th>대상 B</th>':''}</tr>${fields.map((n,i)=>`<tr><th>${n}</th><td>${field('a',i)}</td>${c.mode?'<td>'+((c.mode===i+1&&i<2||c.mode===3&&i<4)?field('b',i):'<small>동일</small>')+'</td>':''}</tr>`).join('')}</table></div><small id="summary">${esc(conditionText(c))}</small></div>`:empty('조건 없이도 기록할 수 있어요.'))+['method','memo','members','url'].map((k,i)=>`<label class="sp">${['분석 방법','결론 및 메모','참여자','근거 자료 경로 또는 URL'][i]}<input value="${esc(o[k])}" oninput="temp.${k}=this.value"></label>`).join(''),'<small>적용 전에는 원래 초안이 유지됩니다.</small>'+B('초안에 적용','applyConfig()','pri'))}
function field(k,i){return `<input aria-label="${fields[i]} ${k}" style="width:100%;padding:6px" value="${esc(temp.c[k][i])}" oninput="temp.c.${k}[${i}]=this.value.trim();syncC()">`}
function syncC(){let c=temp.c;c.a.forEach((v,i)=>{if(!(i<2&&c.mode==i+1||i<4&&c.mode==3))c.b[i]=v});$('#summary').textContent=conditionText(c)}
function applyConfig(){let c=temp.c;if(c){syncC();if([...c.a,...c.b].some(v=>!v)||c.mode&&c.a.join('|').toLowerCase()==c.b.join('|').toLowerCase())return $('#err').textContent='모든 조건을 채우고 비교 대상의 차이를 확인하세요.'}
editing=false;Object.assign(draft(temp.id),temp);save();dlg.close();render()}
