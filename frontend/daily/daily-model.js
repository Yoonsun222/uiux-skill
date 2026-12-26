// One field order for editor arrays, Daily submissions and demo filters.
function canCompare(mode, index) {
  return (index < 2 && mode === index + 1) || (mode === 3 && index < 4)
}

// Target A is the baseline. Older drafts hold only a and b; further targets go to more.
const maxTargets = 8
const targetName = (i) => String.fromCharCode(65 + i)

function conditionTargets(c) {
  return c.mode ? [c.a, c.b, ...(c.more || [])] : [c.a]
}

function conditionSets(c) {
  if (!c) return []
  return conditionTargets(c).map((values) =>
    Object.fromEntries(fields.map((name, i) => [name, values[i] ?? ''])),
  )
}

function value(c, i) {
  if (!c) return '—'
  return [...new Set(conditionTargets(c).map((values) => values[i] || ''))].join(' / ')
}

function conditionText(c) {
  if (!c) return '조건 없음'
  const parts = fields.flatMap((key,i)=>conditionTargets(c).some(values=>values[i]) ? [key+' '+value(c,i)] : [])
  return parts.length ? [modes[c.mode] + (c.more?.length ? ' (' + conditionTargets(c).length + '개 대상)' : ''), ...parts].join(' · ') : '필요한 조건만 입력하세요.'
}

// Same rule as the server: differing values must be filled in and no two targets may match.
function conditionProblem(c) {
  if (!c?.mode) return ''
  const targets = conditionTargets(c)
  const changed = fields.map((_, i) => i).filter((i) => targets.some((values) => (values[i] || '') !== (c.a[i] || '')))
  if (targets.some((values) => changed.some((i) => !values[i]))) return '비교할 항목의 값을 모든 대상에 입력하세요.'
  const keys = targets.map((values) => JSON.stringify(changed.map((i) => values[i].toLowerCase())))
  if (new Set(keys).size < keys.length) return '비교할 항목에 대상마다 서로 다른 값을 입력하세요.'
  return ''
}

function conditionsFromRecord(record) {
  const sets = record.condition_sets?.length ? record.condition_sets : [record.conditions || {}]
  const targets = sets.map((set) => fields.map((key) => set[key] || ''))
  if (!targets.flat().some(Boolean)) return null
  const [a, b = [...a], ...more] = targets
  return { mode: sets[1] ? record.mode || 0 : 0, a, b, ...(more.length ? { more } : {}) }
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
  const values = conditionTargets(c).map(side => (side[index] || '').toLowerCase())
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
    previous_plan: currentTaskPlan(row),
    author: row.who,
    owners: row.members,
    kind: types[row.type],
    method: row.method,
    memo: [row.memo,...['가설','검증 방법','판단'].map((label,i)=>row['hypothesis'+i]?.trim() ? label+' · '+row['hypothesis'+i] : '')].filter(Boolean).join('\n'),
    url: row.url,
    ...(row.files?.length ? {files:row.files} : {}),
    mode: row.c?.mode,
    ...(row.c ? { condition_sets: conditionSets(row.c) } : { conditions: {} }),
  }))
}
