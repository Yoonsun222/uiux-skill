// The condition panel is the same on a Daily card and in the full-page editor.
const wideConditions = new Set()
const parkedConditions = new Map()

function conditionSwitch(o) {
  return `<button class="switch" role="switch" aria-checked="${!!o.c}" aria-label="분석 조건 입력" onclick="toggleConditions('${o.id}')"><i></i></button>`
}

function blankConditions() {
  return { mode: 0, a: fields.map(() => ''), b: fields.map(() => '') }
}

function toggleConditions(id) {
  const row = draft(id)
  if (row.c) {
    parkedConditions.set(id, row.c)
    row.c = null
  } else row.c = parkedConditions.get(id) || defaultsForTask(dailyTask(row)) || blankConditions()
  save()
  render()
  $('#r' + id).querySelector('.switch').focus({ preventScroll: true })
}

function setConditions(id, value) {
  draft(id).c = value
  save()
  render()
}

function resetConditions(id) {
  const values = defaultsForTask(dailyTask(draft(id)))
  if (!values) return msg('이 업무에 등록된 기본 조건이 없어요.')
  setConditions(id, values)
}

function setConditionMode(id, mode) {
  const c = draft(id).c
  setConditions(id, { mode, a: [...c.a], b: [...c.a] })
}

function setCondition(id, side, index, value) {
  const c = draft(id).c
  const targets = [c.a, c.b, ...(c.more || [])]
  for (const values of targets) fields.forEach((_, i) => (values[i] ||= ''))
  targets[side][index] = value.trim()
  for (const values of targets.slice(1)) c.a.forEach((v, i) => {
    if (!canCompare(c.mode, i)) values[i] = v
  })
  save()
  const root = $('#r' + id)
  root.querySelector('.dailyConditions').textContent = conditionText(c)
  root.querySelectorAll('[data-condition-state]').forEach((cell) => (cell.innerHTML = compareState(c, +cell.dataset.conditionState)))
  root.querySelectorAll('[data-same]').forEach((cell) => (cell.textContent = c.a[cell.dataset.same] || '—'))
  root.querySelectorAll('.conditionTable [data-side]').forEach((input) =>
    input.classList.toggle('diff', targets[input.dataset.side][input.dataset.index] !== c.a[input.dataset.index]))
}

// A copied target starts from the last one, so only the differing cells need typing.
function addTarget(id, count = 1, source = -1) {
  const c = draft(id).c
  if (conditionTargets(c).length >= maxTargets) return msg('비교 대상은 ' + maxTargets + '개까지 추가할 수 있어요.')
  const targets = conditionTargets(c)
  const length = Math.min(count, maxTargets - targets.length)
  const copies = Array.from({length}, () => [...targets.at(source)])
  setConditions(id, { ...c, more: [...(c.more || []), ...copies] })
  $('#r' + id).querySelector('.conditionTable tbody').rows[targets.length].querySelector('input').focus({ preventScroll: true })
}

function removeTarget(id, index) {
  const c = draft(id).c
  const [a, b, ...more] = conditionTargets(c).filter((_, i) => i !== index)
  setConditions(id, { mode: c.mode, a, b, ...(more.length ? { more } : {}) })
}

function compareState(c, index) {
  const own = conditionTargets(c)[index]
  const changed = fields.filter((_, i) => (c.a[i] || '') !== (own[i] || ''))
  if (!changed.length) return '<span class="muted">기준과 다른 값을 입력하세요.</span>'
  if (changed.some((name) => !own[fields.indexOf(name)] || !c.a[fields.indexOf(name)])) return '<span class="muted">빈 값을 입력하세요.</span>'
  const twin = conditionTargets(c).findIndex((values, i) => i < index && !fields.some((_, n) => (values[n] || '').toLowerCase() !== (own[n] || '').toLowerCase()))
  if (twin >= 0) return '<span class="muted">대상 ' + targetName(twin) + '와 같습니다.</span>'
  return '<span class="ok">비교 가능 (' + (changed.length === 1 ? changed[0] + '만' : changed.length + '개 항목') + ' 다름)</span>'
}

function conditionPanel(o) {
  const c = o.c
  if (!c) return ''
  const id = o.id
  const targets = conditionTargets(c)
  const wide = wideConditions.has(id) || fields.some((_, i) => i > 4 && targets.some((values) => values[i]))
  const shown = fields.map((name, i) => [name, i]).filter(([, i]) => wide || i < 5)
  const input = (values, side, i) =>
    `<input class="mono ${(values[i] || '') !== (c.a[i] || '') ? 'diff' : ''}" data-side="${side}" data-index="${i}" aria-label="${fields[i]} ${targetName(side).toLowerCase()}" value="${esc(values[i])}" oninput="setCondition('${id}',${side},${i},this.value)">`
  const copy = side => c.mode && targets.length < maxTargets
    ? I('copy', "addTarget('" + id + "',1," + side + ')', '대상 ' + targetName(side) + ' 복제') : ''
  const row = (values, side) => `<tr><th class="mono ${side ? '' : 'blue'}">${targetName(side)}${side ? '' : ' (기준)'}${copy(side)}</th>${shown.map(([, i]) => '<td>' +
    (!side || canCompare(c.mode, i) ? input(values, side, i) : '<span class="mono muted" data-same="' + i + '">' + esc(c.a[i] || '—') + '</span>') + '</td>').join('')}${side
    ? `<td><span class="targetState"><span data-condition-state="${side}">${compareState(c, side)}</span>${targets.length > 2 ? I('x', "removeTarget('" + id + "'," + side + ')', '대상 ' + targetName(side) + ' 삭제') : ''}</span></td>`
    : '<td class="muted">기준 대상</td>'}</tr>`
  const history = o.taskId || (!connectedWorkspace && o.t >= 0)
  return `<details class="conditionPanel" ${o.type===0 ? 'open' : ''}><summary>${ic('down')}<b>분석 조건 비교</b>${chip(c.mode ? '대상 ' + targets.length + '개' : '대상 A만', 'line blue')}<small>눌러서 접기 · 펼치기</small></summary><div class="conditionBody">
    <div class="between"><div class="row">${seg(modes, c.mode, "setConditionMode('" + id + "',@)")}
      ${fields.length > 5 && !wide ? B(ic('plus') + '설비 · Layer · 기간 항목', "wideConditions.add('" + id + "');render()", 'btn compact') : ''}</div>
      <div class="row">${history ? B(ic('clock') + '이전 조건 가져오기', "previousConditions('" + id + "')", 'btn compact') : ''}
      ${o.taskId ? B(ic('undo') + '업무 기본값 다시 적용', "resetConditions('" + id + "')", 'btn compact') : ''}</div></div>
    <div class="scroll"><table class="conditionTable"><thead><tr><th>대상</th>${shown.map(([name]) => '<th>' + name + '</th>').join('')}<th>비교 상태</th></tr></thead><tbody>${targets.map(row).join('')}</tbody></table></div>
    <div class="between"><small>이 일지에서 바꾼 조건은 업무와 다른 일지에 영향을 주지 않습니다.</small>${c.mode && targets.length < maxTargets ? B('+' + Math.min(5,maxTargets-targets.length) + '개 일괄 추가', "addTarget('" + id + "',5)", 'btn compact', '마지막 대상 복제 · 최대 ' + maxTargets + '개') + B(ic('plus') + '비교 대상 추가', "addTarget('" + id + "')", 'btn compact') : ''}</div></div></details>`
}

async function previousConditions(id) {
  const row = draft(id)
  let found
  if (row.taskId) {
    const task = row.taskId
    try {
      const { rows } = await workspaceApi.historyPage({ task })
      if (draft(id) !== row || row.taskId !== task || ![1, 14].includes(page)) return
      found = rows.filter((r) => r.work_date <= row.d).map(conditionsFromRecord).find(Boolean)
    } catch {
      return msg('이전 조건을 불러오지 못했어요.')
    }
  } else found = clone(L.find((r) => r.t === row.t && r.d <= row.d && r.c)?.c || null)
  if (!found) return msg('이 업무에 조건을 남긴 이전 기록이 없어요.')
  setConditions(id, found)
  msg('직전 기록의 조건을 가져왔어요.')
}

/* Full-page editor for one draft. It edits the same autosaved row. */
let editingId = ''
let editorRecords = null
let editorTab = 0

function openEditor(id) {
  editingId = id
  editorTab = 0
  go(14)
}

function editorCrumbs() {
  const row = draft(editingId)
  const task = row && dailyTask(row)
  return B(ic('left') + 'Daily로 돌아가기', 'go(1)', 'btn') + '<div class="hide">' +
    crumbs([['Daily', 'go(1)'], ...(task?.kpi_no ? [['#' + esc(task.kpi_no)]] : []), [row ? esc(draftTaskName(row)) : '활동 작성']]) + '</div>'
}

function editorPage() {
  const o = draft(editingId)
  if (!o) return title('활동 작성') + empty('초안을 찾을 수 없어요. Daily 목록에서 다시 선택하세요.')
  const id = o.id
  return `<div class="strip"><div class="editorTop">
      <label>수행일 (날짜를 바꿔도 업무 유지)<input type="date" value="${o.d}" onchange="if(this.value){update('${id}','d',this.value);date=this.value}"></label>
      <label>소속 KPI · 업무<span class="fieldGap" data-draft="${id}">${taskSelect(o)}</span></label>
      <label>참여자<input value="${esc(o.members)}" oninput="update('${id}','members',this.value)"></label></div></div>
    <div class="split editor" id="r${id}" data-draft="${id}"><div class="stack">
      <section class="panel"><small>활동 유형</small><div class="row typeButtons">${types.map((name, i) =>
        `<button class="${i === o.type ? 'pri' : 'btn'}" aria-pressed="${i === o.type}" onclick="update('${id}','type',${i},true)">${name}</button>`).join('')}</div></section>
      <section class="panel stack tightStack"><div class="row"><h2>분석 조건</h2>${conditionSwitch(o)}<small class="dailyConditions">${esc(o.c ? conditionText(o.c) : '꺼짐 (조건 없이 기록)')}</small></div>${conditionPanel(o)}</section>
      <section class="panel stack tightStack entry">
        <label>분석 방법<input value="${esc(o.method)}" oninput="update('${id}','method',this.value)"></label>${methodPicker(o)}
        ${blockBar()}${activityFields(o)}${planField(o)}
        <label>결론 및 메모<textarea rows="3" oninput="update('${id}','memo',this.value)">${esc(o.memo)}</textarea></label>
        <label>근거 자료 경로 또는 URL<input class="mono" value="${esc(o.url)}" oninput="update('${id}','url',this.value)"></label>
        <details><summary>가설 · 검증 기록</summary>${['가설','검증 방법','판단'].map((label,i)=>'<label>'+label+'<textarea rows="2" data-key="hypothesis'+i+'" oninput="update(this.closest(&quot;[data-draft]&quot;).dataset.draft,this.dataset.key,this.value)">'+esc(o['hypothesis'+i])+'</textarea></label>').join('')}</details>
        ${connectedWorkspace ? fileField() : ''}</section>
    </div><section class="panel flush" id="editorHistory" aria-live="polite"></section></div>
    <div class="editorBar"><small>현재 상태: <b>임시초안</b> (확정 전까지 동료에게 보이지 않습니다)</small><div class="row">
      ${B(ic('trash') + '초안 삭제', "discard('" + id + "')", 'btn danger')}${B('임시초안 저장', "save().then(()=>msg(local&&!draftConflict?'임시초안을 저장했어요.':draftSaveLabel()))", 'btn')}
      ${B(ic('copy') + '이 행만 Excel로 복사', "copyDaily('" + id + "')", 'btn')}
      ${B(ic('up') + '확정(발행) · 영역 공개', "confirmShare('" + id + "')", 'pri')}</div></div>`
}

async function loadEditor() {
  await loadDailyTasks()
  if (page !== 14 || !draft(editingId)) return
  // The user may already be typing. Refresh the breadcrumb without redrawing the form.
  nav()
  await loadEditorHistory()
}

async function loadEditorHistory() {
  const row = draft(editingId)
  editorRecords = null
  if (row?.taskId && connectedWorkspace) {
    const task = row.taskId
    try {
      const { rows } = await workspaceApi.historyPage({ task })
      if (draft(editingId) !== row || row.taskId !== task) return
      editorRecords = rows.filter((r) => r.work_date <= row.d)
    } catch {
      editorRecords = undefined
    }
  }
  showEditorHistory()
}

function showEditorHistory() {
  const panel = $('#editorHistory')
  if (!panel) return
  const rows = editorRecords
  if (!rows) {
    panel.innerHTML = '<div class="panelHead"><h2>직전 기록</h2></div><p class="pad muted">' +
      (rows === null ? '업무를 선택하면 이전 기록을 볼 수 있어요.' : '이전 기록을 불러오지 못했어요.') + '</p>'
    return
  }
  const last = rows[0]
  const condition = last && conditionsFromRecord(last)
  const part = (label, value, action = '') => value ? '<div class="box"><small>' + label + '</small><p class="note">' + esc(value) + '</p>' + action + '</div>' : ''
  panel.innerHTML = '<div class="tabs even">' + ['직전 기록' + (last ? ' (' + last.work_date.slice(5) + ')' : ''), '누적 진행 (' + rows.length + '건)']
    .map((name, i) => `<button class="${i === editorTab ? 'on' : ''}" aria-pressed="${i === editorTab}" onclick="editorTab=${i};showEditorHistory()">${name}</button>`).join('') + '</div><div class="pad stack tightStack">' +
    (!last ? '<p class="muted">아직 확정한 기록이 없어요.</p>' : editorTab ?
      rows.slice(0, 20).map((r) => '<div class="historyLine"><time>' + r.work_date + '</time> <small>' + esc(r.author || '') + '</small><p class="note">' + esc(r.body) + '</p></div>').join('') :
      '<div class="between"><span class="mono">' + esc(dateLabel(last.work_date) + ' · ' + (last.author || '작성자 미기록')) + '</span>' + chip('확정됨', 'green') + '</div>' +
      part('직전 조건 요약', condition && conditionText(condition), B('이 조건만 적용', "setConditions('" + editingId + "',conditionsFromRecord(editorRecords[0]))", 'btn compact')) +
      part('직전 수행 내용', last.body) + part('직전 관찰 결과', last.result || last.observation) +
      part('직전 다음 계획', last.next_action, B('수행 내용으로 가져오기', 'takePreviousPlan()', 'btn compact'))) + '</div>'
}

function takePreviousPlan() {
  const row = draft(editingId)
  const prefix = row.what && !row.what.endsWith('\n') ? '\n' : ''
  update(row.id, 'what', row.what + prefix + editorRecords[0].next_action, true)
  $('#r' + row.id).querySelector('.entry textarea').focus()
}
