const activityLabels = [
  ['수행 내용', '관찰 결과'],
  ['검증 내용', '검증 결과'],
  ['요청 데이터', '확보 현황'],
  ['논의 내용', '결정 사항'],
  ['공유 내용', '피드백'],
  ['조치 내용', '조치 결과'],
  ['업무 내용', '특이 사항'],
]
const metaFields = [
  ['method', '분석 방법'],
  ['memo', '결론 및 메모'],
  ['members', '참여자'],
  ['url', '근거 자료 경로 또는 URL'],
]
const openMeta = new Set()

function daily() {
  const drafts = readOnly ? [] : db.drafts.filter((o) => o.d === date)
  const logs = L.filter((o) => o.d === date)
  const day = date === today ? '오늘의' : date.slice(5).replace('-', '월 ') + '일'
  return (
    (readOnly ? '' : dailyStrip(drafts, logs)) +
    title(
      day + ' 분석 활동 기록',
      readOnly
        ? '날짜를 선택해 확정된 기록을 확인하세요.'
        : '입력 내용은 개인 임시초안으로 자동 저장되며, <strong>확정(발행)</strong>하면 기록과 첨부가 해당 업무 영역의 모든 열람자에게 공개됩니다.',
      connectedWorkspace ? B('확정 기록 보기', 'jumpToSaved()', 'btn') : B('새 업무', 'editTask(-1)', 'btn'),
      'rule',
    ) +
    dailyWeek() +
    (readOnly ? '' : '<div class="row"><small>선택한 날짜 · 내 초안과 확정 기록을 KPI → 업무 → 한 일 순으로 정리합니다.</small>' +
      B(ic('copy') + 'Excel 한 셀로 복사', 'copyDaily()', 'btn compact') + '</div>') +
    '<p class="muted" id="dailyTaskStatus" role="status">' + esc(readOnly ? '' : dailyTaskStatus) + '</p>' +
    (readOnly
      ? ''
      : '<div class="entry stack">' +
        (drafts.map(entry).join('') ||
          '<div class="panel emptyState">' + ic('daily') + '<p>이 날짜에 작성 중인 초안이 없어요.</p>' +
            B(ic('plus') + '새 Daily 행 추가', 'add(-1,date)', 'btn') + '</div>') +
        '</div>') +
    (connectedWorkspace
      ? approvedPanel()
      : '<section class="panel"><h2 id="sharedRecords" tabindex="-1">확정된 기록 · ' + logs.length + '건</h2>' +
        (logs.map(logRow).join('') || empty('아직 확정한 기록이 없어요.')) + '</section>')
  )
}

function dailyStrip(drafts, logs) {
  const count = drafts.filter((o) => chosen.has(o.id)).length
  return `<div class="strip"><div class="between"><div class="row wideGap">
    <label class="checkLabel"><input id="selectAll" type="checkbox" aria-label="전체 선택" onchange="selectAll(this.checked)">미확정 초안 전체 선택</label>
    <small>기록: 임시초안 <b>${drafts.length}</b>건 · 확정됨 <b id="approvedCount">${connectedWorkspace ? '—' : logs.length}</b>건</small></div>
    <div class="row">${B(ic('plus') + '새 Daily 행 추가', 'add(-1,date)', 'btn')}<button id="saveChosen" class="pri" onclick="confirmShare()" ${count ? '' : 'disabled'}>${ic('up')}선택 행 확정(발행)하기 <span id="selectedCount">(${count}건)</span></button></div>
  </div></div>`
}

function draftStatusPill() {
  return `<span class="statusPill"><i class="dot"></i><span id="draftSaveStatus" data-failed="${!local || draftConflict}" role="status">${esc(draftSaveLabel())}</span></span>` +
    '<button id="mergeDraft" class="btn danger" onclick="compareDrafts()" '+(draftConflict?'':'hidden')+'>충돌 확인</button>' +
    `<button id="retryDraft" class="btn danger" onclick="save()" ${local || draftConflict ? 'hidden' : ''}>다시 시도</button>`
}

function cardSaveState(id) {
  const saved = !serverDrafts ? local : draftBase.get(id)?.json === JSON.stringify(draft(id)) && !uncertainIds.has(id)
  if (saved) return '<i class="dot"></i>임시저장됨 (본인만 보임)'
  if (savingDrafts && !draftConflict) return '<i class="dot wait"></i>저장 중…'
  return '<i class="dot bad"></i><span class="danger">아직 저장되지 않음 (본인만 보임)</span>'
}

function entry(o, index) {
  const id = o.id
  return `<article class="draftCard panel flush" id="r${id}" data-draft="${id}">
    <div class="panelHead"><div class="row"><input class="draftSelect" type="checkbox" aria-label="확정할 초안 선택" ${chosen.has(id) ? 'checked' : ''} onchange="chooseDraft('${id}',this.checked)">
      ${chip('임시초안 · 본인만 보임', 'amber')}<span class="mono muted">#${String(index + 1).padStart(2, '0')}</span></div>
      <div class="draftSelectors">${taskSelect(o)}<select aria-label="활동 유형" onchange="update('${id}','type',+this.value,true)">${opts(types, o.type)}</select></div></div>
    <div class="draftBody">
      <div class="between"><small>본문은 붙여넣기와 줄바꿈을 그대로 보존합니다. 빈 줄에서 /를 입력하면 블록을 넣고, Ctrl + Enter로 이 행을 확정합니다.</small>${B('전체 화면 편집' + ic('open'), "openEditor('" + id + "')", 'link')}</div>
      ${activityFields(o)}${planField(o)}${optionBar(o)}${conditionPanel(o)}
      <div class="metaPanel box" id="meta-${id}" ${openMeta.has(id) ? '' : 'hidden'}>${metaInputs(o)}</div>
    </div>
    <div class="draftFoot"><small class="saveState" data-card-save="${id}">${cardSaveState(id)}</small><div class="row">
      ${o.taskId || (!connectedWorkspace && o.t >= 0) ? B(ic('clock') + '이전 기록 재사용', "previousDaily('" + id + "')", 'btn compact') : ''}
      ${o.taskId || o.t >= 0 ? B(ic('copy') + '같은 업무 추가', "repeatDaily('" + id + "')", 'btn compact', '업무, 활동 유형, 분석 조건, 방법과 참여자를 유지한 새 행') : ''}
      ${B(ic('trash') + '삭제', "discard('" + id + "')", 'btn compact danger')}
      ${B(ic('done') + '이 행 확정하기', "confirmShare('" + id + "')", 'pri compact')}</div></div>
  </article>`
}

function taskSelect(o) {
  return `<select aria-label="업무" data-draft-task="${o.id}" onchange="selectDailyTask('${o.id}',this.value)">${dailyTaskOptions(o)}</select>`
}

function activityFields(o) {
  return '<div class="activityFields">' + ['what', 'result'].map((key, i) => {
    const label = activityLabels[o.type][i]
    return `<label>${label}${i ? '' : ' <span class="danger">*</span>'}<textarea aria-label="${label}" rows="4" placeholder="${label}" oninput="update('${o.id}','${key}',this.value)">${esc(o[key])}</textarea></label>`
  }).join('') + '</div>'
}

function planField(o) {
  return `<div class="planField box"><span>${ic('arrow')}다음 계획</span>
    <select aria-label="계획 처리" onchange="update('${o.id}','rule',+this.value,true)">${opts(plan, o.rule)}</select>
    ${o.rule === 1
      ? `<input aria-label="새 계획" placeholder="새 계획 또는 후속 조치 입력" value="${esc(o.next)}" oninput="update('${o.id}','next',this.value)">`
      : '<span class="note" data-plan>' + esc(currentTaskPlan(o) || '등록된 계획 없음') + '</span>'}</div>`
}

function optionBar(o) {
  return `<div class="between optionBar"><div class="row"><span class="optionLabel">분석 조건 입력</span>${conditionSwitch(o)}<small class="dailyConditions">${esc(o.c ? conditionText(o.c) : '꺼짐 (조건 없이 기록)')}</small></div>
    <button class="btn metaToggle" aria-expanded="${openMeta.has(o.id)}" aria-controls="meta-${o.id}" onclick="toggleMeta('${o.id}',this)">${ic('file')}방법 · 메모 · 참여자 · 근거자료 <span data-meta-count>${metaCount(o)}</span>${ic('down')}</button></div>`
}

function metaCount(o) {
  return '(' + metaFields.filter(([key]) => o[key]?.trim()).length + '/4 작성됨)'
}

function methodPicker(o) {
  const methods = ['추세 분석','분포 비교','상관 분석','회귀 분석','가설 검정','원인 분석'];
  return '<div class="row">'+methods.map(name=>B(name,'toggleMethod('+JSON.stringify(o.id)+','+JSON.stringify(name)+')',
    (o.method||'').split(/[,，]/).some(v=>v.trim()===name)?'pri compact':'btn compact')).join('')+'</div>';
}

function toggleMethod(id,name) {
  const methods = new Set((draft(id).method || '').split(/[,，]/).map(v=>v.trim()).filter(Boolean));
  if (methods.has(name)) methods.delete(name);
  else methods.add(name);
  update(id,'method',[...methods].join(', '),true);
}

function metaInputs(o) {
  return metaFields.map(([key, label]) =>
    `<label>${label} (선택)<input class="${key === 'url' ? 'mono' : ''}" value="${esc(o[key])}" oninput="updateMeta('${o.id}','${key}',this.value)"></label>`).join('') + methodPicker(o) + (connectedWorkspace ? fileField() : '')
}

function updateMeta(id, key, value) {
  update(id, key, value)
  const count = $('#r' + id).querySelector('[data-meta-count]')
  if (count) count.textContent = metaCount(draft(id))
}

function toggleMeta(id, button) {
  const open = !openMeta.has(id)
  check(openMeta, id, open)
  $('#meta-' + id).hidden = !open
  button.setAttribute('aria-expanded', open)
}

function dailyWeek() {
  const start = day(date, -((new Date(date).getUTCDay() + 6) % 7))
  return `<div class="week">${Array.from({ length: 7 }, (_, i) => {
    const d = day(start, i)
    return B(
      '<span>' + weekday(d) + ' ' + d.slice(8) + '</span><small' + (connectedWorkspace ? ' data-record-day="' + d + '"' : '') + '>' +
        (connectedWorkspace ? '—' : L.filter((o) => o.d === d).length + '건') + '</small>',
      "changeDate('" + d + "')",
      d === date ? 'on' : '',
    )
  }).join('')}</div>`
}

function dailyDatePicker() {
  return `<div class="row datePicker">${I('left', 'changeDate(day(date,-7))', '지난주', 'btn')}<input type="date" aria-label="업무일" value="${date}" onchange="changeDate(this.value)">${I('right', 'changeDate(day(date,7))', '다음 주', 'btn')}${B('오늘', 'changeDate(today)', 'btn')}</div>`
}
