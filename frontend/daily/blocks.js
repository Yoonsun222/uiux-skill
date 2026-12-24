// Plain-text blocks. The saved text stays searchable and pastes into Excel unchanged.
const textBlocks = [
  ['layers','소제목','섹션 구분','■ '],
  ['list','글머리표','항목 나열','- '],
  ['check','체크리스트','점검 항목','□ '],
  ['info','핵심 관찰','결론 강조','▶ 핵심: '],
  ['grid','비교 표','탭으로 나눈 표','대상\t기준값\t측정값\t판정\nA\t\t\t\nB\t\t\t'],
  ['copy','인용','동료 의견, 가이드 발췌','> '],
  ['file','코드 블록','스크립트 · SQL · 로그','\x60\x60\x60\n\n\x60\x60\x60']
]
let blockField = null

function blockButtons() {
  return textBlocks.map(([icon, name, hint], i) =>
    `<button type="button" class="menuItem" role="menuitem" onclick="pickBlock(${i})">${ic(icon)}<span><b>${name}</b><small>${hint}</small></span></button>`).join('')
}

function blockBar() {
  return `<div class="blockBar row"><small>블록 넣기 (빈 줄에서 / 입력)</small>${textBlocks.map(([, name], i) =>
    `<button type="button" class="btn compact" onclick="insertFromBar(${i})">${name}</button>`).join('')}</div>`
}

function insertFromBar(index) {
  const field = blockField?.isConnected ? blockField : main.querySelector('.activityFields textarea')
  insertBlock(field, index, false)
}

function insertBlock(field, index, slash) {
  const text = textBlocks[index][3]
  let start = field.selectionStart
  const end = field.selectionEnd
  if (slash) start -= 1
  const newLine = start && field.value[start - 1] !== '\n' ? '\n' : ''
  field.setRangeText(newLine + text, start, end, 'end')
  if (textBlocks[index][1]==='코드 블록') field.selectionEnd = field.selectionStart = field.selectionStart-4
  hideBlockMenu()
  field.focus()
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

function hideBlockMenu() {
  $('#blockMenu')?.remove()
}

function pickBlock(index) {
  insertBlock(blockField, index, true)
}

// A slash opens the menu only on an empty line. Paths such as /fab/data close it again as typing goes on.
main.addEventListener('input', (event) => {
  const field = event.target
  if (!field.matches('.activityFields textarea')) return
  blockField = field
  hideBlockMenu()
  if (event.inputType === 'insertText' && /(^|\n)\/$/.test(field.value.slice(0, field.selectionStart)) && /^(\n|$)/.test(field.value.slice(field.selectionEnd)))
    field.insertAdjacentHTML('afterend', '<div id="blockMenu" class="menuBody blockMenu" role="menu" aria-label="블록 넣기">' + blockButtons() + '</div>')
})
main.addEventListener('focusin', (event) => {
  if (event.target.matches('.activityFields textarea')) blockField = event.target
  if (!event.target.closest('#blockMenu')) hideBlockMenu()
})
main.addEventListener('keydown', (event) => {
  const panel = $('#blockMenu')
  if (!panel || !['ArrowDown', 'ArrowUp', 'Escape'].includes(event.key)) return
  event.preventDefault()
  if (event.key === 'Escape') {
    hideBlockMenu()
    return blockField.focus()
  }
  const items = [...panel.children]
  const now = items.indexOf(document.activeElement)
  const step = event.key === 'ArrowDown' ? 1 : -1
  items[(now + step + items.length + (now < 0 && step < 0 ? 1 : 0)) % items.length].focus()
})
document.addEventListener('click', (event) => {
  if (!event.target.closest('#blockMenu, .activityFields')) hideBlockMenu()
})
