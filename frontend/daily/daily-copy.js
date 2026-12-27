function dailyCopyRows(id) {
  if (id) return [draft(id)].filter(Boolean)
  const drafts = db.drafts.filter(row => row.d === date)
  if (!connectedWorkspace) {
    return drafts.concat(L.filter(row => row.d === date && row.who === workspaceActor()))
  }
  const saved = approvedRows
    .filter(row => row.origin === 'Daily' && row.work_date === date && row.author === workspaceActor())
    .map(row => ({
      taskId: row.task_id, taskTitle: row.task, kpiNo: row.kpi_no,
      what: row.body, result: row.result,
    }))
  return drafts.concat(saved)
}

function dailySummary(rows) {
  const groups = new Map()
  const clean = value => (value || '').replace(/\t/g, '  ').replace(/\r\n?/g, '\n').trim()
  const heading = value => clean(value).replace(/\s+/g, ' ')
  for (const row of rows) {
    const body = clean(row.what)
    const result = clean(row.result)
    if (!body && !result) continue
    const group = connectedWorkspace && dailyTaskGroups.find(g =>
      row.taskId ? g.tasks.some(task => task.id === row.taskId) : row.kpiNo && g.no === row.kpiNo)
    const demo = !connectedWorkspace && T[row.t]
    const kpi = group?.title || kpis[demo?.k] || (row.kpiNo ? '#' + row.kpiNo :
      row.taskId ? 'KPI 미확인' : row.taskTitle ? '일반 업무' : '업무 미선택')
    const key = group?.no ?? demo?.k ?? kpi
    if (!groups.has(key)) groups.set(key, { title: heading(kpi), tasks: new Map() })
    const tasks = groups.get(key).tasks
    const title = heading(row.taskId ? draftTaskName(row) : row.taskTitle || demo?.n || '업무 미선택')
    const taskKey = row.taskId ?? (demo ? row.t : title)
    if (!tasks.has(taskKey)) tasks.set(taskKey, { title, lines: [] })
    const lines = tasks.get(taskKey).lines
    if (body) lines.push('    - ' + body.replaceAll('\n', '\n      '))
    if (result) lines.push((body ? '      ↳ ' : '    - ') + '결과: ' + result.replaceAll('\n', '\n        '))
  }
  return [...groups.values()].map(group => {
    const lines = ['■ [KPI] ' + group.title]
    for (const task of group.tasks.values()) lines.push('  ▶ [Task] ' + task.title, ...task.lines)
    return lines.join('\n')
  }).join('\n\n')
}

async function copyDaily(id) {
  if (connectedWorkspace && (dailyTaskStatus || (!id && approvedStatus))) {
    return msg(dailyTaskStatus || approvedStatus)
  }
  const text = dailySummary(dailyCopyRows(id))
  if (!text) return msg('복사할 수행 내용이나 결과를 먼저 입력해 주세요.')
  if (text.length > 32767) return msg('Excel 한 셀 분량을 넘었어요. 전체 화면 편집에서 행별로 복사해 주세요.')
  // Excel reads HTML as a table. Keep each line break inside the same cell.
  const html = '<table><tr><td style="white-space:pre-wrap;mso-number-format:\'\\@\'">' +
    esc(text).replace(/^ +/gm, spaces => '&nbsp;'.repeat(spaces.length))
      .replaceAll('\n', '<br style="mso-data-placement:same-cell">') + '</td></tr></table>'
  const tsv = '"' + text.replaceAll('"', '""') + '"'
  try {
    if (navigator.clipboard?.write && window.ClipboardItem) {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], {type:'text/html'}),
        'text/plain': new Blob([tsv], {type:'text/plain'}),
      })])
    } else {
      await navigator.clipboard.writeText(tsv)
    }
    msg('복사했어요. Excel에서 셀 하나를 선택하고 Ctrl+V를 누르세요.')
  } catch {
    modal('직접 복사하기', '<p>자동 복사가 차단됐어요. Ctrl+C로 복사한 뒤 Excel 셀을 더블클릭하고 붙여넣으세요.</p>' +
      '<textarea id="dailyCopyText" aria-label="Daily 요약" rows="12" readonly>' + esc(text) + '</textarea>')
    $('#dailyCopyText').select()
  }
}
