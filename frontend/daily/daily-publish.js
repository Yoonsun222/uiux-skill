function dailyError(row, selector, message) {
  const field = $('#r' + row.id).querySelector(selector)
  const folded = field.closest('details')
  if (folded) folded.open = true
  field.setAttribute('aria-invalid', 'true')
  const error = document.createElement('small')
  error.id = 'dailyError'
  error.setAttribute('role', 'alert')
  error.textContent = message
  field.setAttribute('aria-describedby', error.id)
  field.after(error)
  field.scrollIntoView({ block: 'center' })
  field.focus({ preventScroll: true })
}

function clearDailyError() {
  const field = main.querySelector('[aria-describedby="dailyError"]')
  field?.removeAttribute('aria-invalid')
  field?.removeAttribute('aria-describedby')
  $('#dailyError')?.remove()
}
main.addEventListener('input', (event) => {
  if (event.target.getAttribute('aria-describedby') === 'dailyError') clearDailyError()
})

let batch = []
function confirmShare(id) {
  if (main.querySelector('.fileField input:disabled')) return msg('첨부 파일을 읽는 중입니다.')
  clearDailyError()
  batch = db.drafts.filter((o) => (page === 14 || o.d === date) && (id ? o.id === id : chosen.has(o.id)))
  if (!batch.length) return msg('확정할 초안을 선택해 주세요.')
  for (const row of batch) {
    const task = row.taskId ? dailyTask(row) : T[row.t]
    if (account && !task?.can_edit)
      return dailyError(row, '[data-draft-task]', dailyTaskStatus || '참여 중인 업무를 선택하세요.')
    if (!task) return dailyError(row, '[data-draft-task]', '업무를 선택하세요.')
    if (row.taskId && (task.closedOn || task.status === '완료'))
      return dailyError(row, '[data-draft-task]', '업무나 KPI를 재개한 뒤 저장하세요.')
    if (!row.what.trim()) return dailyError(row, 'textarea', '내용을 입력하세요.')
    if (row.rule === 1 && !row.next.trim())
      return dailyError(row, '[aria-label="새 계획"]', '새 계획을 입력하세요.')
    const problem = conditionProblem(row.c)
    if (problem) return dailyError(row, '[data-side="1"]', problem)
  }
  let a = batch.filter((o) => o.rule)
  if (new Set(a.map(taskPlanKey)).size < a.length)
    return msg('한 업무의 계획 변경은 한 행에서만 지정하세요.')
  modal(
    batch.length + '건을 확정(발행)할까요?',
    '<p class="notice quiet">' + ic('info') + (connectedWorkspace
      ? '확정하면 해당 업무 영역을 열람할 수 있는 모든 계정이 기록과 첨부 파일을 볼 수 있습니다. 편집은 쓰기 권한이 있는 업무 참여자만 가능합니다.'
      : '이 브라우저의 데모 기록에 저장합니다.') + '</p>' +
      batch
        .map(
          (o) =>
            `<div class="box"><b>${esc(draftTaskName(o))}</b><p>${esc(o.what)}</p><p>${esc(o.c ? conditionText(o.c) : '분석 조건 없음')} · ${plan[o.rule]} ${o.rule === 1 ? esc(o.next) : ''}</p>${(o.files||[]).map(f=>'<small>'+esc(f.name)+' · '+fileSize(f.size)+'</small>').join(' ')}</div>`,
        )
        .join(''),
    B('돌아가기', 'dlg.close()', 'btn') +
      B(ic('up') + '확정하고 공개', 'publish()', 'pri'),
  )
}
let publishing = false

async function publish() {
  if (publishing) return
  const selected = batch.slice()
  const actions = dlg.querySelectorAll('footer button')

  publishing = true
  for (const button of actions) button.disabled = true
  try {
    const completed = await withDraftLock(async () => {
      if (connectedWorkspace) {
        // Keep the check, server submission and cleanup in the same critical section.
        await persistNow()
        if (
          selected.some(
            (row) => uncertainIds.has(row.id) || draftBase.get(row.id)?.json !== JSON.stringify(row),
          )
        ) {
          $('#err').textContent = draftSaveLabel()
          return false
        }
        const response = await workspaceApi.publish(dailyPayload(selected))
        if (!response.ok) {
          $('#err').textContent = (await response.json()).error || '저장하지 못했어요.'
          return false
        }
      }
      await finishDrafts(selected)
      return true
    })
    if (!completed) return
  } catch {
    $('#err').textContent = '저장 결과를 확인하지 못했어요. 연결을 확인하고 다시 시도하세요.'
    return
  } finally {
    publishing = false
    for (const button of actions) button.disabled = false
  }
  dlg.close()
  if (page === 14) go(1)
  else {
    render()
    if (connectedWorkspace) await Promise.all([loadApproved(), loadDailyTasks()])
  }
  msg(selected.length + '건을 확정했어요.')
}

async function finishDrafts(selected) {
  for (const row of selected) {
    const task = T[row.t]
    if (task && row.rule) task.next = row.rule === 1 ? row.next : ''
    task?.changes.unshift(row.d + ' · 분석자 A · 기록 추가 · ' + plan[row.rule])
    if (!connectedWorkspace) {
      row.next = task.next
      L.unshift(row)
    }
    chosen.delete(row.id)
    draftBase.delete(row.id)
  }
  db.drafts = db.drafts.filter((row) => !selected.includes(row))
  L.sort((a, b) => b.d.localeCompare(a.d))
  await persistNow()
}
