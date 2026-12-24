function draftRows(query = '') {
  const term = query.trim().toLocaleLowerCase();
  const matches = db.drafts.filter(item =>
    [draftTaskName(item), item.what, item.result, item.d].some(value =>
      String(value || '').toLocaleLowerCase().includes(term))
  );
  return matches.map(draftCard).join('') || empty(term ? '일치하는 초안이 없어요.' : '현재 초안이 없어요.');
}

function draftCard(item) {
  const text = [item.what, item.result].filter(value => value?.trim()).join('\n');
  return '<article class="panel stack tightStack draftPreview"><div class="between"><div class="row">' + chip('임시초안 · 본인만 보임','amber') +
    chip(types[item.type]) + '<small>업무일 <time>' + esc(item.d) + '</time></small></div><div class="row">' +
    B('초안 삭제',"discard('" + item.id + "')",'btn compact danger') + B(ic('edit') + '이어서 작성',"resume('" + item.id + "')",'pri compact') +
    '</div></div><h2>' + esc(draftTaskName(item)) + '</h2><div class="box stack slim"><small>작성 중인 내용 미리보기</small><p class="note clamp">' +
    esc(text || '아직 입력한 내용이 없어요.') + '</p>' + (item.c ? '<div><span class="chip line mono wrapText">' + esc(conditionText(item.c)) + '</span></div>' : '') + '</div></article>';
}

function drafts() {
  return title('임시 저장함 ' + chip('자동저장 · 본인만 보임','amber'), '아직 확정(발행)하지 않은 활동 초안입니다. 확정하기 전까지 팀 이력에 공개되지 않습니다.',
    B(ic('daily') + 'Daily로 이동','go(1)','btn'),'rule') +
    '<div class="between"><h2>활동 초안 <span class="count">' + db.drafts.length + '건</span></h2><label class="search draftSearch">' + ic('search') +
    '<input type="search" aria-label="초안 검색" placeholder="업무명, 내용 또는 날짜" oninput="document.getElementById(&quot;draftRows&quot;).innerHTML=draftRows(this.value)"></label></div>' +
    '<div class="stack" id="draftRows">' + draftRows() + '</div>';
}
