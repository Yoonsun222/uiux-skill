function draftRows(query = '') {
  const term = query.trim().toLocaleLowerCase();
  const matches = db.drafts.filter(item =>
    [draftTaskName(item), item.what, item.result, item.d].some(value =>
      String(value || '').toLocaleLowerCase().includes(term))
  );
  return matches.map(item => B(
    '<span class="sq paper">'+ic('file')+'</span><time>'+esc(item.d)+'</time>'+
    '<span class="draftPreview"><b>'+esc(draftTaskName(item))+'</b><small>'+
    esc(item.what || item.result || '입력 대기')+'</small></span>'+
    '<span class="resumeDraft">이어서 작성 '+ic('right')+'</span>',
    "resume('"+item.id+"')",'draftRow'
  )).join('') || empty(term ? '일치하는 초안이 없어요.' : '현재 초안이 없어요.');
}
function drafts() {
  return title('임시 저장', '개인 초안 · ' + db.drafts.length + '건') +
    '<label class="draftSearch">초안 검색<input type="search" placeholder="업무명, 내용 또는 날짜" oninput="document.getElementById(&quot;draftRows&quot;).innerHTML=draftRows(this.value)"></label>' +
    '<div class="panel" id="draftRows">' + draftRows() + '</div>';
}
