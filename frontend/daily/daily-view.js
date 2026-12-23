function daily() {
  const start = day(date, -((new Date(date).getUTCDay() + 6) % 7))
  const a = db.drafts.filter((o) => o.d === date)
  const ls = L.filter((o) => o.d === date)
  return (
    title(
      'Daily',
      readOnly ? '날짜를 선택해 저장된 기록을 확인하세요.' : '',
      (connectedWorkspace && !readOnly
        ? B('저장 기록 보기', 'jumpToSaved()', 'btn')
        : connectedWorkspace
          ? ''
          : B('새 업무', 'editTask(-1)', 'btn')) + B(ic('plus') + '기록 추가', 'add(-1,date)', 'pri'),
    ) +
    `${dailyDatePicker()}${dailyWeek(start)}
<p class="muted" id="dailyTaskStatus" role="status">${esc(dailyTaskStatus)}</p><div class="between tools"><h2>개인 초안 <span class="num">${a.length}</span></h2><small>Tab 이동　·　Shift + Enter 줄바꿈　·　Ctrl + Enter 현재 행 저장 확인</small></div>${dailySheet(a)}${dailyFooter(a)}${connectedWorkspace ? (readOnly ? '' : '<small class="draftHint">개인 초안은 계정별로 DB에 자동 저장됩니다. 확정하면 참여자가 기록을 볼 수 있어요.</small>') + approvedPanel() : '<div class="panel top"><h2 id="sharedRecords" tabindex="-1">공유된 기록 · ' + ls.length + '건</h2>' + (ls.map(logRow).join('') || empty('아직 공유한 기록이 없어요.')) + '</div>'}`
  )
}
function entry(o) {
  let id = o.id,
    action = (k) => "update('" + id + "','" + k + "',",
    labels = [
      ['수행 내용', '관찰 결과'],
      ['검증 내용', '검증 결과'],
      ['요청 데이터', '확보 현황'],
      ['논의 내용', '결정 사항'],
      ['공유 내용', '피드백'],
      ['조치 내용', '조치 결과'],
      ['업무 내용', '특이 사항'],
    ][o.type]
  return `<tr id="r${id}"><td><input type="checkbox" aria-label="저장할 행 선택" ${chosen.has(id) ? 'checked' : ''} onchange="chooseDraft('${id}',this.checked)"></td>${dailyTaskCell(o, id, action)}${['what', 'result'].map((k, i) => `<td data-title="${labels[i]}"><textarea aria-label="${labels[i]}" rows="3" placeholder="${labels[i]}" oninput="${action(k)}this.value)">${esc(o[k])}</textarea></td>`).join('')}${dailyPlanCell(o, action)}<td>${connectedWorkspace ? B('행 저장', "confirmShare('" + id + "')", 'btn saveRow', '현재 행 저장 확인') : ''}${B(o.c ? '조건 적용' : '상세 설정', "configure('" + id + "')", o.c ? 'on' : 'btn',conditionText(o.c))}${B('삭제', "discard('" + id + "')", 'muted')}</td></tr>`
}

function dailyWeek(start) {
  return `<div class="week">${Array.from({ length: 7 }, (_, i) => {
    let d = day(start, i)
    return B(
      weekday(d) +
        ' ' +
        d.slice(8) +
        '<small' +
        (connectedWorkspace ? ' data-record-day="' + d + '"' : '') +
        '>' +
        (connectedWorkspace ? '—' : L.filter((o) => o.d === d).length + '건') +
        '</small>',
      "changeDate('" + d + "')",
      d == date ? 'on' : '',
    )
  }).join('')}</div>`
}

function dailyFooter(a) {
  return `<footer><small id="counter"><b id="selectedCount">${a.filter((o) => chosen.has(o.id)).length}건 선택</b> · <span id="draftSaveStatus" data-failed="${!local || draftConflict}" role="status">${esc(draftSaveLabel())}</span> <button id="retryDraft" class="btn" onclick="save()" ${local || draftConflict ? 'hidden' : ''}>초안 저장 재시도</button></small><button id="saveChosen" class="pri" onclick="confirmShare()" ${a.some((o) => chosen.has(o.id)) ? '' : 'disabled'}>${connectedWorkspace ? '선택한 기록 저장' : '선택한 기록 공유 (데모)'}</button></footer>`
}

function dailyDatePicker() {
  return `<div class="row top">${I('left', 'changeDate(day(date,-7))', '지난주', 'btn')}<input type="date" aria-label="업무일" value="${date}" onchange="changeDate(this.value)">${I('right', 'changeDate(day(date,7))', '다음 주', 'btn')}${B('오늘', 'changeDate(today)', 'btn')}</div>`
}

function dailySheet(a) {
  return `<div class="scroll sheetwrap"><table class="entry"><thead><tr><th><input type="checkbox" aria-label="전체 선택" onchange="selectAll(this.checked)" ${a.length && a.every((o) => chosen.has(o.id)) ? 'checked' : ''}></th><th>업무 / 유형</th><th>수행 내용 *</th><th>관찰 결과</th><th>다음 계획</th><th>상세</th></tr></thead><tbody>${a.map(entry).join('')}</tbody></table>${B(ic('plus') + '행 추가', 'add(-1,date)', 'link pad')}</div>`
}

function dailyTaskCell(o, id, action) {
  return `<td><select aria-label="업무" data-draft-task="${id}" onchange="selectDailyTask('${id}',this.value)">${dailyTaskOptions(o)}</select><select aria-label="활동 유형" onchange="${action('type')}+this.value,true)">${opts(types, o.type)}</select>${o.c && connectedWorkspace ? '<small class="dailyConditions" title="'+esc(conditionText(o.c))+'">'+esc(conditionText(o.c))+'</small>' : ''}<div class="dailyReuse">${o.taskId || (!connectedWorkspace && o.t >= 0) ? B('이전 기록', "previousDaily('" + id + "')", 'link') : ''}${o.taskId || o.t >= 0 ? B('같은 업무 추가', "repeatDaily('" + id + "')", 'link', '업무, 활동 유형, 분석 조건, 방법과 참여자를 유지한 새 행') : ''}</div></td>`
}

function dailyPlanCell(o, action) {
  return `<td><select aria-label="계획 처리" onchange="${action('rule')}+this.value,true)">${opts(plan, o.rule)}</select>${o.rule === 1 ? `<textarea aria-label="새 계획" oninput="${action('next')}this.value)">${esc(o.next)}</textarea>` : '<small data-plan>' + esc(currentTaskPlan(o) || '등록된 계획 없음') + '</small>'}</td>`
}
