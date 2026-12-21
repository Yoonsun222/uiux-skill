function draftRows(query = '') {
  const term = query.trim().toLocaleLowerCase();
  const matches = db.drafts.filter(item =>
    [draftTaskName(item), item.what, item.result, item.d].some(value =>
      String(value || '').toLocaleLowerCase().includes(term))
  );
  return matches.map(item =>
    '<div class="between"><small>' + esc(item.d) + '</small>' + feed(item, true) + '</div>'
  ).join('') || empty(term ? '일치하는 초안이 없어요.' : '현재 초안이 없어요.');
}
function drafts() {
  return title('임시 저장', '개인 초안 · ' + db.drafts.length + '건') +
    '<label class="draftSearch">초안 검색<input type="search" placeholder="업무명, 내용 또는 날짜" oninput="document.getElementById(&quot;draftRows&quot;).innerHTML=draftRows(this.value)"></label>' +
    '<div class="panel" id="draftRows">' + draftRows() + '</div>';
}
