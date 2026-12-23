# 계정 권한과 데이터 무결성 점검

단일 PC용 DeepFlow에서 합성 사용자와 임시 SQLite DB로 확인한 범위다. 운영 계정과 실제 업무 파일은 사용하지 않았다.

| 점검 항목 | 확인한 동작 | 재검증 위치 |
|---|---|---|
| 세션 | 만료 시각에 세션이 제거된다. 비밀번호·권한 변경과 계정 비활성화 후 기존 세션은 사용할 수 없다. | test_accounts.py |
| 계정 관리 | 활성 상태는 참·거짓 값, 참여 업무는 중복 없는 양의 정수 목록이어야 한다. 대상 계정이 없으면 변경을 거부한다. 영역 밖 업무를 포함한 변경은 전체 취소한다. | test_accounts.py |
| 개인 초안 | 같은 업무 참여자도 타인의 초안을 수정·삭제·확정할 수 없다. 여러 행의 확정 도중 버전 충돌이 발생하면 앞선 행의 확정과 초안 삭제도 취소한다. | test_workspace_drafts.py |
| 확정 기록 | 이전 버전에서 보낸 정정은 거부한다. 기존 본문, 수정자, 수정 사유와 버전을 유지한다. 같은 저장 요청을 다시 받아도 중복 등록하지 않는다. | test_workspace_drafts.py, test_daily_retry.py |
| 백업 | 파일 검사값, DB 구조, 참조, 관리자 계정, 주요 JSON 자료형을 검사한다. 손상된 기록은 미리보기와 복구 단계에서 거부한다. 복구 전 백업 실패 시 원래 DB를 유지한다. | test_backups.py, test_favorites.py |
| 화면 연동 | 관리자와 작성자의 영역별 검색, 두 탭의 동시 작성, 복구 후 재로그인과 복구 취소를 확인한다. | tests/integration/workflow.test.cjs |

Python 테스트는 저장소 루트에서 `python -m unittest discover -s tests/backend`로 실행한다. 브라우저 테스트는 Playwright와 Chromium이 준비된 환경에서 저장소 루트의 `node --test tests/frontend/*.test.cjs tests/integration/*.test.cjs`로 실행한다.

## 운영 전 남은 확인

백업은 원본 DB와 같은 디스크에 암호화 없이 저장된다. PC의 파일 접근 권한과 별도 장치 보관 절차는 운영 환경에서 확인해야 한다. JSON 형식 검사는 값의 업무상 정확성이나 Excel 원본과의 일치 여부를 보증하지 않는다. 실제 DB 크기에서 백업 중 화면 대기 시간도 측정해야 한다.
