function review() {
  return title('자료 가져오기', 'Excel 원문을 검토한 뒤 승인한 활동만 팀 이력에 저장합니다.') +
    '<section class="panel stack tightStack"><h2>로컬 이관 도구 열기</h2><p>프로젝트 폴더의 <strong>DeepFlow.cmd</strong>를 실행한 뒤, 열린 홈에서 ‘자료 가져오기’를 선택하세요.</p></section>';
}

function workspaceProfile() {
  if (!account) return '';
  const admin = account.role === '관리자';
  return '<section class="panel flush"><div class="panelHead"><h2>내 계정</h2>' + chip(account.role,'blue') + '</div><div class="pad between"><div><b>' +
    esc(account.name) + '</b><br><small>열람 범위 · ' + esc(account.area === '*' ? '전체 영역' : account.area) + '</small></div><div class="row"><a class="btn" href="account">' +
    (admin ? '사용자 관리' : '비밀번호 변경') + '</a>' + (admin ? B('활동 및 변경 이력','openActivityLog()','btn') : '') +
    B('로그아웃','signOut()','btn') + '</div></div></section>';
}

function settings() {
  return title('설정','계정, 백업과 이 브라우저의 화면 설정을 관리합니다.','','rule') + workspaceProfile() + backupSection() +
    '<section class="panel flush"><div class="panelHead"><h2>화면</h2><small>이 브라우저에만 적용</small></div><div class="pad between"><div><b>업무 목록 행 높이</b><br><small>' +
    (connectedWorkspace ? '개인 초안과 확정 기록은 로컬 DB에, 화면 설정은 브라우저에 저장됩니다.' : '데모 기준일은 2026년 12월 21일입니다. 입력 내용은 이 브라우저에만 저장됩니다.') +
    '</small></div>' + seg(['기본','촘촘하게'],+db.dense,'db.dense=!!@;save();render()') + '</div></section>';
}
