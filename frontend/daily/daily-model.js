// One field order for editor arrays, Daily submissions and demo filters.
function canCompare(mode, index) {
  return (index < 2 && mode === index + 1) || (mode === 3 && index < 4)
}

function conditionSets(c) {
  if (!c) return []
  return (c.mode ? [c.a, c.b] : [c.a]).map((values) =>
    Object.fromEntries(fields.map((name, i) => [name, values[i] ?? ''])),
  )
}

function value(c, i) {
  if (!c) return '—'
  return c.mode && c.a[i] !== c.b[i] ? c.a[i] + ' / ' + c.b[i] : c.a[i]
}

function conditionText(c) {
  if (!c) return '조건 없음'
  const parts = fields.flatMap((key,i)=>c.a[i] || c.b[i] ? [key+' '+value(c,i)] : [])
  return parts.length ? [modes[c.mode], ...parts].join(' · ') : '필요한 조건만 입력하세요.'
}

function defaultsForTask(task) {
  const values = fields.map(key=>task?.effective?.[key] || '')
  return values.some(Boolean) ? {mode:0,a:values,b:[...values]} : null
}

function matchesCondition(c, index, filter) {
  if (!filter) return true
  const terms = filter.toLowerCase().split(',').map(term => term.trim()).filter(Boolean)
  if (!terms.length) return true
  if (!c) return false
  const values = (c.mode ? [c.a, c.b] : [c.a]).map(side => (side[index] || '').toLowerCase())
  return terms.every(term => values.some(value => value.includes(term)))
}

function dailyPayload(selected) {
  const plans = new Map(
    selected.filter((row) => row.rule).map((row) => [taskPlanKey(row), row.rule === 1 ? row.next : '']),
  )
  return selected.map((row) => ({
    draft_id: row.id,
    draft_version: draftBase.get(row.id)?.version,
    work_date: row.d,
    task: draftTaskName(row),
    task_id: row.taskId,
    body: row.what,
    result: row.result,
    next_action: plans.get(taskPlanKey(row)) ?? currentTaskPlan(row),
    change_plan: Boolean(row.rule),
    author: row.who,
    owners: row.members,
    kind: types[row.type],
    method: row.method,
    memo: row.memo,
    url: row.url,
    mode: row.c?.mode,
    ...(row.c ? { condition_sets: conditionSets(row.c) } : { conditions: {} }),
  }))
}
