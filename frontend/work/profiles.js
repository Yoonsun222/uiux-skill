// Only explicit overrides belong to a task. Placeholder values track the KPI.
const defaultFields = ['설비 분류','설비명','Layer','호기','Recipe','PM','Step','Sensor']
function defaultForm(own={}, parent=null) {
  const help = parent ? '빈칸은 KPI 조건을 따릅니다. 직접 입력하면 이 업무에만 적용됩니다.' :
    '선택 사항입니다. 하위 업무와 새 Daily의 기본값으로 사용합니다.'
  return '<fieldset class="conditionDefaults"><legend>기본 분석 조건</legend><small>'+help+'</small><div class="formGrid four">'+
    defaultFields.map(name=>`<label>${name}<input class="mono" name="default_${name}" aria-label="${name}" maxlength="200"
      value="${esc(own[name] || '')}" placeholder="${esc(parent?.[name] ? 'KPI · '+parent[name] : '선택 입력')}"></label>`).join('')+
    '</div></fieldset>'
}
function workFormData(form) {
  const data=Object.fromEntries(new FormData(form))
  if (form.querySelector('.conditionDefaults')) {
    data.defaults={}
    for (const key of defaultFields) {
      const input='default_'+key
      if (data[input]?.trim()) data.defaults[key]=data[input].trim()
      delete data[input]
    }
  }
  return data
}
function defaultSummary(item) {
  const values=defaultFields.filter(k=>item.effective?.[k])
  if(!values.length) return ''
  return '<div class="conditionSummary">'+values.map(k=>
    '<div class="tile box"><small>'+k+(item.defaults[k]?'':' · KPI 상속')+'</small><span class="mono">'+esc(item.effective[k])+'</span></div>').join('')+'</div>'
}

function deleteAction(kind,item) {
  const task=kind==='task'
  if(readOnly || !(account?.role==='관리자' || (task?item.can_edit:item.can_manage))) return ''
  return B(task?'업무 삭제':'KPI 삭제', 'confirmWorkDelete("'+kind+'")','btn danger')
}
function confirmWorkDelete(kind) {
  const task=kind==='task'
  const item=task?managedTask:managedKpis.find(k=>k.no===managedKpiNo)
  const ref=task?item.id:item.no
  const note=task?'업무 목록과 새 Daily의 선택지에서 사라집니다.':
    '하위 업무 '+item.tasks.length+'건도 함께 숨겨집니다. KPI를 복원하면 함께 돌아옵니다.'
  modal((task?'업무':'KPI')+' 삭제', '<h3 class="big">'+esc(item.title)+'</h3><p>'+note+
    '</p><p>작성한 Daily와 분석 이력은 보존됩니다. KPI 관리의 휴지통에서 복원할 수 있습니다.</p>',
    B('취소','closeModal()','btn')+
    B('휴지통으로 이동','setWorkVisibility("'+kind+'",'+JSON.stringify(ref)+',true)','btn danger'))
}
async function setWorkVisibility(kind,ref,deleted) {
  if(publishing) return
  publishing=true
  try {
    const response=await workspaceApi.manage('work-visibility',{kind,ref,deleted})
    const data=await response.json()
    if(!response.ok) { $('#err').textContent=data.error; return }
    dlg.close()
    dailyTaskGroups=[]
    go(deleted ? (kind==='task' ? 3 : 2) : page)
    msg(deleted?'휴지통으로 이동했어요.':'복원했어요.')
  } catch { msg('처리 결과를 확인하지 못했어요. 목록을 새로고침하세요.') }
  finally { publishing=false }
}
async function openWorkTrash(){
  modal('휴지통','<div id="trashItems" class="stack slim">불러오는 중…</div>')
  const panel=$('#trashItems')
  try{
    const {kpis,tasks}=await workspaceApi.trash()
    panel.innerHTML=[...kpis,...tasks].map(item=>{
      const task=item.id!=null
      const name=task?'업무 · '+(item.kpi_no?'#'+item.kpi_no:'KPI 미연결'):'KPI #'+item.no
      const ref=task?item.id:item.no
      return '<div class="between box"><div><small>'+esc(name)+'</small><p>'+esc(item.title)+'</p></div>'+
        B('복원','setWorkVisibility("'+(task?'task':'kpi')+'",'+JSON.stringify(ref)+',false)','btn')+'</div>'
    }).join('') || empty('복원할 항목이 없어요.')
  }catch{panel.textContent='휴지통을 불러오지 못했어요.'}
}
