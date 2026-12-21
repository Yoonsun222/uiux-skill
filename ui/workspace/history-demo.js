// Read-only Daily examples for the history design view.
const historyDemo = (() => {
  const labels = ['대제목','Status','Date','Recipe','Step','Sensors','진행 사항','향후 계획']
  const source = [
    ['[A] KPI14 RF 영향 분석','Spec Out','2026.08.01 ~ 2026.11.11','A','10, 15','RF Power','데이터 추출 완료, 상관분석 진행 중','추가 Step 검증'],
    ['[A] KPI14 RF 영향 분석','Spec Out','2026.08.01 ~ 2026.11.11','A','10, 15, 19','RF Power','Step 19 데이터 추출 완료','Step별 상관계수 비교']
  ]
  const destinations = ['업무','검증 티켓','활동','분석 조건','조건 버전']
  const variants = [
    ['업무 중심','전체 업무','같은 제목은 업무 하나로 묶고 조건과 계획은 최신 값으로 바꿉니다. 날짜별로는 분석 기간과 진행 사항만 남습니다.',[0,0,2,0,0,0,2,0]],
    ['검증 중심','검증 티켓','이번 사례에서는 Step 19 추가를 별도 검증으로 봅니다. 기존 티켓을 유지하고 새 티켓에 조건과 계획을 기록합니다.',[0,1,1,1,1,1,2,1]],
    ['활동별 조건','분석 탐색','일지를 쓸 때마다 분석 기간과 설비 조건을 활동에 복사합니다. 조건이 같아도 날짜별로 따로 남습니다.',[0,2,3,3,3,3,2,2]],
    ['일지 중심','Daily','업무를 따로 만들지 않고 일지 한 건을 목록 한 줄로 표시합니다. 같은 대제목도 날짜별로 반복됩니다.',[2,2,2,2,2,2,2,2]],
    ['조건 버전','조건 이력','Recipe·Step·Sensors 조합이 달라질 때만 새 버전을 만듭니다. 같은 조합으로 다시 분석하면 기존 버전에 활동을 연결합니다.',[0,2,2,4,4,4,2,0]]
  ]
  let mode=0, day=1, field=4
  const dateLabel = d => '12월 '+(d?18:16)+'일'
  const task = source[0][0].replace(/^\[A\] KPI14 /,'')
  function choose(m,d,f) {
    mode=m;day=d;field=f
    main.innerHTML=view()
  }
  function view() {
    const [,list,rule,map]=variants[mode], raw=source[day]
    const target=j=> mode===3?'일지':destinations[map[j]]
    const value=(j,d=day)=>source[map[j]===0?1:d][j]
    const btn=(label,action,active,cls='')=>`<button class="${cls} ${active?'on':''}" aria-pressed="${active}" onclick="historyDemo.choose(${action})">${label}</button>`
    const tabs=variants.map(([n],i)=>btn('Case '+(i+1)+'　'+n,[i,day,field],mode===i)).join('')
    const input=labels.map((l,j)=>btn(`<span>${l}</span><b>${raw[j]}</b><small>${target(j)}</small>`,[mode,day,j],field===j,'origin')).join('')
    const heads=[['업무명','현재 Step','다음 계획','최근 기록'],['티켓','검증 범위','Step','작성일'],['활동일','진행 사항','Step','설비 상태'],['작성일','대제목','진행 사항'],['버전','Recipe','Step','Sensors','연결 활동']][mode]
    function row(d){
      const a=source[d], date=dateLabel(d)
      const cells=[
        [task,a[4],a[7],date],
        ['Ticket '+(d+1),d?'추가 검증':'최초 검증',a[4],date],
        [date,a[6],a[4],a[1]],
        [date,a[0],a[6]],
        ['V'+(d+1),a[3],a[4],a[5],date]
      ][mode]
      const action=[mode,mode===0?day:d,field]
      return `<tr class="${mode===0||day===d?'selected':''}" onclick="historyDemo.choose(${action})">${cells.map((v,k)=>'<td data-label="'+heads[k]+'">'+(k?v:btn(v,action,mode===0||day===d,'link'))+'</td>').join('')}</tr>`
    }
    const dest=[task,'Ticket '+(day+1),dateLabel(day)+' 활동',dateLabel(day)+' 일지','V'+(day+1)][mode]
    const detail=(j,d=day)=>`<div class="datum ${field===j&&(map[j]===0||d===day)?'match':''}"><small>${['업무명','설비 상태','분석 대상 기간','Recipe','Step','Sensors','진행 사항','향후 계획'][j]}</small><b>${j===0&&mode!==3?task:value(j,d)}</b></div>`
    function group(name,idx,d=day){
      return '<div class="histGroup"><h3>'+name+'</h3><div class="histFields">'+idx.map(j=>detail(j,d)).join('')+'</div></div>'
    }
    const daily=d=>group(dateLabel(d)+' 활동',[2,6],d)
    const detailBody=[
      ()=>group('업무 · 현재 조건',[0,1,3,4,5,7])+daily(1)+daily(0),
      ()=>group('검증 티켓 · '+(day?'추가 검증':'최초 검증'),[1,2,3,4,5,7])+group(dateLabel(day)+' 활동',[6]),
      ()=>group('활동 기록',[1,6,7])+group('이 활동의 분석 조건',[2,3,4,5]),
      ()=>group('일지 본문',[0,1,2,3,4,5,6,7]),
      ()=>group('조건 버전 V'+(day+1),[3,4,5])+group(dateLabel(day)+' 연결 활동',[1,2,6])+group('업무 · 최신 계획',[7])
    ][mode]()
    const changed=!day&&map[field]===0&&raw[field]!==value(field)
    const trace=field===0&&mode!==3?'[A]는 설비 분류, KPI14는 원문 표기입니다. 업무명은 ‘RF 영향 분석’으로 묶고 KPI는 자동 연결하지 않습니다.':
      changed?`16일의 ‘${raw[field]}’ → 18일의 ‘${value(field)}’. 업무에는 최신 값만 남습니다.`:
      `${dateLabel(day)} ${labels[field]} ‘${raw[field]}’ → ${target(field)}의 ${['대제목','설비 상태','분석 대상 기간','Recipe','Step','Sensors','진행 사항','향후 계획'][field]}`+
      (field===4?[' · 16일의 Step 10, 15는 덮어씁니다.',' · Ticket 1과 2에 따로 남습니다.',' · 날짜별로 복사합니다.',' · 해당 일지에서만 확인합니다.',' · V1과 V2로 구분합니다.'][mode]:'')
    return title('이력 설계 비교','같은 RF 영향 분석 일지 2건을 정리하는 다섯 가지 방법',tag('예시 데이터 · 읽기 전용'))+
    `<div class="historyView">
      <div class="tabs row top caseTabs">${tabs}</div>
      <div class="ruleBox">${ic('compare')}<strong>${variants[mode][0]}</strong><span>${rule}</span></div>
      <div class="historyLayout">
        <section class="panel rawPanel"><div class="between"><h2>① Daily 원문</h2>${ic('file')}</div>
          <div class="seg sp">${[0,1].map(d=>btn(dateLabel(d),[mode,d,field],day===d)).join('')}</div>
          <div class="origin cap"><span>원본 항목</span><span>입력한 값</span><span>저장 위치</span></div>${input}
          <p class="muted sp">항목을 누르면 결과에서 해당 값이 강조됩니다.</p>
          <p class="sp"><b>12월 18일 변경</b>　Step 10, 15 → 10, 15, 19</p>
        </section>
        <div class="outcome">
          <section class="panel"><div class="between"><h2>② ${list}<span class="num">${mode===0?1:2}</span></h2><span class="muted ${field===0&&mode!==3?'match':''}">${mode===3?'작성일순':'업무명 · '+task}</span></div>
            <div class="scroll sp"><table class="tasks"><thead><tr>${heads.map(h=>'<th>'+h+'</th>').join('')}</tr></thead><tbody>${row(1)}${mode===0?'':row(0)}</tbody></table></div>
          </section>
          <section class="panel sp"><div class="between"><h2>${dest}</h2>${tag('상세')}</div>
            <div class="trace" aria-live="polite">${trace}</div>${detailBody}
          </section>
        </div>
      </div>
    </div>`
  }
  return {view,choose}
})()
