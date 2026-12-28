# DeepFlow

KPI와 업무를 관리하고, Daily 분석 기록과 Excel 이관 자료를 함께 검색하는 로컬 웹 앱입니다.

## 실행

Windows에서 [DeepFlow.cmd](DeepFlow.cmd)를 실행하면 로컬 서버가 시작되고 브라우저가 열립니다. 첫 실행 전에는 [설치와 이관 안내](backend/README.md)를 참고하세요.

기본 DB는 `data/deepflow.sqlite3`에 있습니다. 백업은 같은 위치의 `deepflow.sqlite3.backups/`에 보관합니다. 서버 실행 시 `--db`를 지정하면 지정한 파일을 기준으로 저장합니다.

기존 설치에서 `src/dailyImporter/`에 기본 DB가 남아 있으면 해당 파일과 그 옆의 백업을 계속 사용합니다. 새 위치와 기존 위치에 같은 이름의 DB가 모두 존재하면 실행을 멈춥니다. 이 경우 `DeepFlow.cmd --db "DB 전체 경로"`로 사용할 파일을 지정하세요. 실제 자료가 포함된 `data/`의 내용은 Git에서 제외합니다.

## 현장 확인과 사용자 인터뷰

- [분석가 협의·검수 매뉴얼 PDF](output/pdf/DeepFlow-analyst-manual.pdf)와 [편집용 원본](docs/operations/analyst-manual.md)에서 현재 구현된 기능의 시연 순서와 검수 기준을 확인합니다.
- [초대문과 합의서 양식](docs/operations/analyst-workshops.md)으로 첫 회의를 준비하고 변경 범위와 재시험 결과를 기록합니다.
- [서버 담당자 체크리스트](docs/operations/server-checklist.md)로 설치 담당자, 가용 자원, 접속 경로와 데이터 보관 정책을 확인합니다.
- [분석가 인터뷰 가이드](docs/operations/analyst-feedback.md)에 따라 최근 분석 한 건을 재현하고 기존 업무와 비교합니다.
- [현장 기록용 Excel](docs/operations/DeepFlow-field-notes.xlsx)을 사내 승인 저장소에 복사해 사용합니다. 비밀번호나 개인키는 기록하지 말고 작성본은 GitHub에 올리지 마세요.

## 여러 PC에서 사용하기

Linux 서버라면 [Docker 설치 및 운영 안내](deploy/linux/README.md)를 사용합니다.

Windows 서버 한 대에서 [팀 서버 설치 안내](docs/operations/team-server.md)에 따라 관리자와 인증서를 준비하고 [DeepFlow-Team.cmd](DeepFlow-Team.cmd)를 실행합니다. 팀원은 각자 브라우저에서 서버 주소에 접속합니다. 기존 DeepFlow.cmd는 로컬 모드로 동작합니다.

## 분석 지식과 팀 현황

- **분석 지식 라이브러리**에서 확정된 Daily 또는 Excel 이관 기록을 선택해 원인, 해결 방법, 태그를 등록합니다. 업무 참여자 중 작성 권한이 있는 사람과 관리자가 등록할 수 있습니다. 기록당 한 사례를 공유하며 수정은 등록한 참여자와 관리자가 할 수 있습니다. 원문 수정 후에는 ‘원문 변경’ 표시를 확인하세요.
- **업무 캘린더**에서 시작일과 마감일, KPI 목표 기한, 확정 기록을 월별로 봅니다. 날짜를 선택해 해당 업무나 활동을 열 수 있습니다. ‘내 담당·작성만’은 일정은 담당자, 기록은 작성자가 본인인 경우를 보여 줍니다.
- **팀장 대시보드**는 관리자와 시스템 관리에서 ‘팀장 대시보드 열람’을 허용한 계정만 볼 수 있습니다. 업무 영역을 지정하면 해당 범위로 제한됩니다. 전체 영역(*)을 허용한 계정은 전체 팀을 볼 수 있습니다. 이 옵션은 계정 관리 권한을 부여하지 않습니다.
- 업무량은 미완료 업무를 주 담당자 기준으로 한 번씩 집계합니다. 기한이 오늘보다 이른 미완료 업무가 지연 항목입니다. 종료된 KPI의 업무와 휴지통 항목은 제외합니다. KPI별 업무 완료율은 완료된 하위 업무 수를 전체 하위 업무 수로 나눈 값입니다.

## 알림과 협업

- **홈 → 내 알림**에서 내가 담당하는 업무의 종료 예정일과 KPI 목표 기한을 확인합니다. 기한이 지났거나 3일 이내인 항목을 표시합니다. 항목을 누르면 상세 화면이 열립니다.
- **홈 → 주간보고서 예약**에서 월요일 수신 시각을 선택합니다. 서버 PC 시각을 기준으로 지난 월요일부터 일요일까지의 보고서 링크가 개인 알림함에 도착합니다. 서버가 꺼져 있었다면 재실행 시 최근 한 주를 전달합니다. 수신 시각 버튼을 눌러 변경하거나 해제할 수 있습니다.
- 알림함은 최근 12건의 보고서 링크를 보여 줍니다. 열 때 현재 계정이 볼 수 있는 전체 영역의 확정 기록을 다시 집계하므로 수정한 내용도 반영됩니다. 외부 메일 발송은 하지 않습니다.
- **업무 상세 → 업무 댓글**에서 참여자는 댓글을 작성하고 다른 참여자 한 명을 선택해 멘션할 수 있습니다. 댓글은 업무를 열람할 수 있는 사람에게 공개됩니다. 멘션을 받은 사람은 홈에서 해당 알림을 눌러 읽음 처리합니다.
- **KPI 상세 → 월별 업무 완료율**은 최근 6개월의 완료 업무 수를 전체 업무 수로 나눈 비율입니다. 휴지통의 업무는 제외합니다. 서버가 실행된 달의 마지막 집계값을 사용하며, 집계 전 과거 수치는 추정하지 않습니다.

## 폴더 구조

- `frontend/`에는 화면과 스타일, `backend/`에는 Python 서버와 업무 로직이 있습니다.
- `tests/`는 backend, frontend, integration, performance로 나뉩니다.
- `assets/`에는 로고와 미리보기 이미지, `docs/`에는 설계·운영·성능 문서가 있습니다.

## 기능별 코드

| 기능 | 브라우저 | Python 서버 |
|---|---|---|
| 앱 시작과 통신 | [메인 HTML](frontend/index.html), [공통 코드](frontend/core/) | [서버](backend/run.py), [API](backend/api/routes.py) |
| 홈·KPI·전체 업무 | [work](frontend/work/) | [업무 관리](backend/work/), [DB](backend/database/) |
| Daily·초안·분석 조건 | [daily](frontend/daily/) | [daily](backend/daily/) |
| 분석 탐색과 이력 비교 | [history](frontend/history/) | [조회와 캐시](backend/daily/history_query.py) |
| 계정·활동 로그·백업 | [admin](frontend/admin/) | [계정과 로그](backend/admin/), [백업 및 복구](backend/admin/backups.py) |
| Excel 이관 | [계정·이관 화면](frontend/web/) | [파싱과 승인](backend/migration/), [CLI](backend/migration/import_cli.py) |

화면 스타일은 [styles](frontend/styles/)에서 관리합니다. 새 스크립트와 스타일을 추가할 때는 해당 기능 폴더에 넣고 메인 HTML에서 로드하세요. [v6.2 실제 화면 16종](frontend/archive/README.md)에서 최신 화면과 이전 시안을 확인할 수 있습니다. 로컬에서는 `frontend/archive/index.html`을 열어 방향키로 이동하세요.

## 문서와 검증

- [설계](docs/design/)에 초기 요구사항과 설계서가 있습니다. 현재 동작은 [운영 문서](docs/operations/)와 [성능 측정 기록](docs/performance/)을 참고하세요.
- [Python 테스트](tests/backend/)는 저장소 루트에서 서버 의존성이 설치된 Python으로 `python -m unittest discover -s tests/backend -v`를 실행합니다.
- [브라우저 테스트 안내](tests/README.md)에 Node.js와 Chromium 설치 방법이 있습니다. 저장소 루트에서 `node --test tests/frontend/*.test.cjs tests/integration/*.test.cjs`를 실행합니다.
