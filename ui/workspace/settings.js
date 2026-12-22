function review() {
  return title('자료 가져오기', 'Excel 원문을 검토한 뒤 승인한 활동을 SQLite에 저장합니다.', '') +
    '<section class="panel top"><h2>로컬 이관 도구 열기</h2><p class="sp">프로젝트 폴더의 <strong>DeepFlow.cmd</strong>를 실행한 뒤, 열린 홈에서 ‘자료 가져오기’를 선택하세요.</p></section>';
}
function logos(){return '<div class="panel top"><h3>로고 선택</h3><div class="marks">'+marks.map((m,i)=>B('<small>'+String.fromCharCode(65+i)+'</small>'+m+'<strong>DeepFlow</strong>','db.mark='+i+';save();render()',i===(db.mark||0)?'on':'btn')).join('')+'</div></div>'}
function workspaceProfile() {
  if (!account) return '';
  return '<section class="panel top"><h3>' + esc(account.name) + ' · ' + esc(account.role) +
    '</h3><p class="sp">열람 범위 · ' + esc(account.area === '*' ? '전체 영역' : account.area) +
    '</p><div class="row sp"><a class="btn" href="account">' +
    (account.role === '관리자' ? '사용자 관리' : '비밀번호 변경') + '</a>' +
    (account.role === '관리자' ? B('활동 및 변경 이력','openActivityLog()','btn') : '') +
    B('로그아웃','signOut()','btn') + '</div></section>';
}
function settings(){return title('설정','브라우저별 화면 설정','')+workspaceProfile()+backupSection()+logos()+'<div class="panel top"><h3>업무 목록 행 높이</h3>'+seg(['기본','촘촘하게'],+db.dense,'db.dense=!!@;save();render()','row top')+empty(connectedWorkspace ? '개인 초안과 확정 기록은 로컬 SQLite에, 화면 설정은 브라우저에 저장됩니다.' : '데모 기준일은 2026년 12월 21일입니다. 입력 내용은 이 브라우저에만 저장됩니다.')+'</div>'}
