let dailyTaskGroups = []
let dailyTaskStatus = ''
let dailyTaskRequest = 0

async function loadDailyTasks() {
  const request = ++dailyTaskRequest
  dailyTaskStatus = 'KPI 업무를 불러오는 중…'
  try {
    const [groups,tasks] = await Promise.all([workspaceApi.kpis(),workspaceApi.tasks()])
    const general = tasks.filter(task=>!task.kpi_no)
    if (general.length) groups.push({no:'ETC',title:'일반 업무',tasks:general})
    if (request !== dailyTaskRequest) return
    dailyTaskGroups = groups
    dailyTaskStatus = ''
  } catch {
    if (request !== dailyTaskRequest) return
    dailyTaskStatus = 'KPI 업무를 불러오지 못했어요.'
  }
  const status = $('#dailyTaskStatus')
  if (status) status.textContent = dailyTaskStatus
  for (const select of main.querySelectorAll('[data-draft-task]')) {
    const row = draft(select.dataset.draftTask)
    if (row) {
      select.innerHTML = dailyTaskOptions(row)
      const planLabel = $('#r' + row.id)?.querySelector('[data-plan]')
      if (planLabel) planLabel.textContent = currentTaskPlan(row) || '등록된 계획 없음'
    }
  }
}

function dailyTaskOptions(row) {
  const demo = opts(
    T.map((task) => task.n),
    row.taskId ? -1 : row.t,
  )
  const options = '<option value="-1">업무 선택</option>'
  if (!connectedWorkspace) return options + demo
  const groups = dailyTaskGroups
    .filter((kpi) => kpi.tasks.length)
    .map(
      (kpi) =>
        '<optgroup label="' +
        esc('#' + kpi.no + ' · ' + kpi.title) +
        '">' +
        kpi.tasks
          .map(
            (task) =>
              '<option value="db:' +
              task.id +
              '"' +
              (task.id === row.taskId ? ' selected' : '') +
              (task.can_edit === false || kpi.closed_on || task.status === '완료' ? ' disabled' : '') +
              '>' +
              esc(task.title) +
              (task.can_edit === false
                ? ' (조회 전용)'
                : task.status === '완료' || kpi.closed_on
                  ? ' (종료)'
                  : '') +
              '</option>',
          )
          .join('') +
        '</optgroup>',
    )
    .join('')
  const pending =
    row.taskId && !dailyTask(row)
      ? '<option selected value="db:' +
        Number(row.taskId) +
        '">' +
        esc(row.taskTitle || '선택한 KPI 업무') +
        '</option>'
      : ''
  return options + pending + groups
}

function dailyTask(row) {
  for (const kpi of dailyTaskGroups) {
    const task = kpi.tasks.find((task) => task.id === row.taskId)
    if (task) return { ...task, closedOn: kpi.closed_on }
  }
  return null
}

function draftTaskName(row) {
  return row.taskId ? (dailyTask(row)?.title ?? row.taskTitle ?? 'KPI 업무') : name(row.t)
}

function selectDailyTask(id, selection) {
  const row = draft(id)
  const taskId = selection.startsWith('db:') ? Number(selection.slice(3)) : null
  const demoIndex = taskId ? -1 : Number(selection)
  const changed = row.taskId !== taskId || row.t !== demoIndex
  const hadConditions = !!row.c
  row.taskId = taskId
  row.t = demoIndex
  const task = dailyTask(row)
  row.taskTitle = task?.title || ''
  row.area = task?.area || dailyTaskGroups.find(g=>g.tasks.some(t=>t.id===taskId))?.area
  if (changed) {
    row.c = defaultsForTask(task)
    if (row.c) msg('업무 기본 조건을 불러왔어요. 분석 조건에서 수정할 수 있어요.')
    else if (hadConditions) msg('업무가 바뀌어 이전 분석 조건을 해제했어요.')
  }
  save()
  render()
  if (page === 14) loadEditorHistory()
}

function taskPlanKey(row) {
  return row.taskId ? 'db:' + row.taskId : row.t
}

function currentTaskPlan(row) {
  return row.taskId ? dailyTask(row)?.next_plan || '' : T[row.t]?.next || ''
}
function resume(id) {
  date = draft(id).d
  go(1)
  let r = $('#r' + id)
  r.scrollIntoView({ block: 'center' })
  r.querySelector(draft(id).t < 0 && !draft(id).taskId ? 'select' : 'textarea').focus()
}
function add(t, d, c = null) {
  let o = blank(t, d)
  if (connectedWorkspace) {
    o.who = workspaceActor()
    o.members = o.who
  }
  o.c = c
  db.drafts.unshift(o)
  save()
  resume(o.id)
}
function repeatDaily(id) {
  const source = draft(id)
  const row = {
    ...blank(source.t, source.d),
    taskId: source.taskId,
    taskTitle: draftTaskName(source),
    type: source.type,
    c: clone(source.c),
    method: source.method,
    members: source.members,
    who: connectedWorkspace ? workspaceActor() : source.who,
  }
  db.drafts.unshift(row)
  save()
  resume(row.id)
}

async function previousDaily(id) {
  const row = draft(id)
  let history = []
  if (row.taskId) {
    const task = row.taskId
    try {
      history = (await workspaceApi.historyPage({ task })).rows
      if (![1, 14].includes(page) || draft(id) !== row || row.taskId !== task || dlg.open) return
    } catch {
      return msg('이전 기록을 불러오지 못했어요.')
    }
  }
  const records = row.taskId
    ? history
        .filter((r) => r.task_id === row.taskId && r.work_date <= row.d && r.author === row.who)
        .map((r) => ({
          date: r.work_date,
          what: r.body,
          result: r.result,
          next: r.next_action,
          method: r.method,
          memo: r.memo,
          url: r.url,
        }))
    : L.filter((r) => r.t === row.t && r.d <= row.d && r.who === row.who).map((r) => ({
        ...r,
        date: r.d,
      }))
  if (!records.length)
    return msg('선택한 날짜까지 이 업무에 직접 작성한 기록이 없어요.')
  modal(
    '이전 기록 재사용 · ' + esc(draftTaskName(row)),
    '<label class="sp">내 기록<select id="previousRecord">' +
      records
        .map(
          (r, i) =>
            '<option value="' +
            i +
            '">' +
            esc(r.date + ' · ' + (r.what || '').slice(0, 55)) +
            '</option>',
        )
        .join('') +
      '</select></label><p class="muted sp">선택한 항목만 빈칸에 채웁니다. 작성 중인 내용과 업무 계획은 유지됩니다.</p>' +
      '<div id="previousFields"></div>',
    B('취소', 'closeModal()', 'btn') + '<button class="pri" id="applyPrevious">빈칸만 채우기</button>',
  )
  const picker = $('#previousRecord')
  const apply = $('#applyPrevious')
  function preview() {
    const record = records[picker.selectedIndex]
    const items = [
      ['what', '수행 내용', record.what],
      ['what', '이전 계획 → 수행 내용', record.next],
      ['result', '관찰 결과', record.result],
      ['method', '분석 방법', record.method],
      ['memo', '결론 및 메모', record.memo],
      ['url', '근거 자료', record.url],
    ].filter(([, , v]) => v && v.trim())
    const panel = $('#previousFields')
    panel.innerHTML = items
      .map(
        ([key, label, value], i) =>
          '<label class="reuseField"><input type="checkbox" value="' +
          i +
          '"' +
          (row[key] ? ' disabled' : '') +
          '><span><b>' +
          label +
          (row[key] ? ' · 작성 중' : '') +
          '</b><br>' +
          esc(value) +
          '</span></label>',
      )
      .join('')
    apply.disabled = true
    panel.onchange = (event) => {
      const check = event.target
      if (check.checked && items[check.value][0] === 'what') {
        for (const other of panel.querySelectorAll('input:checked')) {
          if (other !== check && items[other.value][0] === 'what') other.checked = false
        }
      }
      apply.disabled = !panel.querySelector('input:checked')
    }
    apply.onclick = () => {
      for (const input of panel.querySelectorAll('input:checked')) {
        const [key, , value] = items[input.value]
        if (!row[key]) row[key] = value
      }
      save()
      dlg.close()
      render()
      $('#r' + id)
        .querySelector('textarea')
        .focus()
    }
  }
  picker.onchange = preview
  preview()
}
function update(id, k, v, refresh = false) {
  let o = draft(id)
  o[k] = v
  save()
  if (refresh) render()
}
function changeDate(d) {
  if (!d) return
  date = d
  render()
  if (connectedWorkspace) loadApproved()
  main.querySelector('.week .on')?.focus({ preventScroll: true })
}
function jumpToSaved() {
  const panel = $('#approvedPanel')
  panel.focus({ preventScroll: true })
  panel.scrollIntoView({ block: 'start' })
}
function chooseDraft(id, checked) {
  check(chosen, id, checked)
  updateDraftSelection()
}
function updateDraftSelection() {
  const rows = db.drafts.filter((row) => row.d === date)
  const n = rows.filter((row) => chosen.has(row.id)).length
  const all = $('#selectAll')
  all.checked = !!n && n === rows.length
  all.disabled = !rows.length
  all.indeterminate = n > 0 && n < rows.length
  $('#selectedCount').textContent = '(' + n + '건)'
  $('#saveChosen').disabled = !n
}
function check(s, id, b) {
  if (b) s.add(id)
  else s.delete(id)
}
function discard(id) {
  modal(
    '임시초안을 삭제할까요?',
    '<p>' + esc(draftTaskName(draft(id))) + ' 초안 한 건만 삭제합니다. 확정한 기록은 그대로 남습니다.</p>',
    B('취소', 'dlg.close()', 'btn') +
      B('초안 삭제', "deleteDraft('" + id + "')", 'btn danger'),
  )
}
function deleteDraft(id) {
  db.drafts = db.drafts.filter((o) => o.id !== id)
  chosen.delete(id)
  dlg.close()
  save()
  if (page === 14) go(1)
  else render()
}
function selectAll(checked) {
  for (const box of main.querySelectorAll('.draftSelect')) {
    box.checked = checked
    check(chosen, box.closest('[data-draft]').dataset.draft, checked)
  }
  updateDraftSelection()
}
