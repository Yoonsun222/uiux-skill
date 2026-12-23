let temp,
  prior,
  editing = false
function configure(id) {
  editing = true
  temp = clone(draft(id))
  if (temp.c) {
    for (const side of ['a','b']) temp.c[side] = fields.map((key,i)=>temp.c[side][i] || '')
  }
  prior = !temp.taskId && L.find((o) => o.t === temp.t && o.d <= temp.d && o.c)
  config()
}
function config() {
  let o = temp,
    c = o.c
  modal(
    '상세 설정 · ' + esc(draftTaskName(o)),
    `<div class="between top"><h3>분석 조건</h3><div class="row">${prior ? B('이전 조건 가져오기', 'temp.c=clone(prior.c);config()', 'btn') : ''}${B(c ? '조건 제거' : '조건 추가', c ? 'temp.c=null;config()' : "temp.c={mode:0,a:Array(fields.length).fill(''),b:Array(fields.length).fill('')};config()", 'btn')}</div></div>` +
      (defaultsForTask(dailyTask(o)) ? '<p class="muted sp">이 일지에서 바꾼 조건은 업무와 다른 일지에 영향을 주지 않습니다.</p>'+
        B('업무 기본값 다시 적용','temp.c=defaultsForTask(dailyTask(temp));config()','link') : '') +
      (c ? conditionTable(c) : empty('조건 없이도 기록할 수 있어요.')) +
      ['method', 'memo', 'members', 'url']
        .map(
          (k, i) =>
            `<label class="sp">${['분석 방법', '결론 및 메모', '참여자', '근거 자료 경로 또는 URL'][i]}<input value="${esc(o[k])}" oninput="temp.${k}=this.value"></label>`,
        )
        .join(''),
    '<small>적용 전에는 원래 초안이 유지됩니다.</small>' + B('초안에 적용', 'applyConfig()', 'pri'),
  )
}
function field(k, i) {
  return `<input aria-label="${fields[i]} ${k}" style="width:100%;padding:6px" value="${esc(temp.c[k][i])}" oninput="temp.c.${k}[${i}]=this.value.trim();syncC()">`
}
function syncC() {
  let c = temp.c
  c.a.forEach((v, i) => {
    if (!canCompare(c.mode, i)) c.b[i] = v
  })
  $('#summary').textContent = conditionText(c)
}
function applyConfig() {
  let c = temp.c
  if (c) {
    syncC()
    if (
      (c.mode && c.a.some((v,i)=>v !== c.b[i] && (!v || !c.b[i]))) ||
      (c.mode && c.a.every((v, i) => v.toLowerCase() === c.b[i].toLowerCase()))
    )
      return ($('#err').textContent = '비교할 항목에 서로 다른 대상 A와 B 값을 입력하세요.')
  }
  if (c && !c.a.some(Boolean)) temp.c=null
  editing = false
  Object.assign(draft(temp.id), temp)
  save()
  dlg.close()
  render()
}

function conditionTable(c) {
  return `<div class="box">${seg(modes, c.mode, 'temp.c.mode=@;temp.c.b=[...temp.c.a];config()', 'row')}<div class="scroll sp"><table><tr><th>항목</th><th>대상 A</th>${c.mode ? '<th>대상 B</th>' : ''}</tr>${fields.map((n, i) => `<tr><th>${n}</th><td>${field('a', i)}</td>${c.mode ? '<td>' + (canCompare(c.mode, i) ? field('b', i) : '<small>동일</small>') + '</td>' : ''}</tr>`).join('')}</table></div><small id="summary">${esc(conditionText(c))}</small></div>`
}
