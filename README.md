# DeepFlow

KPI와 업무를 관리하고, Daily 분석 기록과 Excel 이관 자료를 함께 검색하는 로컬 웹 앱입니다.

## 실행

Windows에서 [DeepFlow.cmd](DeepFlow.cmd)를 실행하면 로컬 서버가 시작되고 브라우저가 열립니다. 첫 실행 전에는 [설치와 이관 안내](backend/README.md)를 참고하세요.

기본 DB는 `data/deepflow.sqlite3`에 있습니다. 백업은 같은 위치의 `deepflow.sqlite3.backups/`에 보관합니다. 서버 실행 시 `--db`를 지정하면 지정한 파일을 기준으로 저장합니다.

기존 설치에서 `src/dailyImporter/`에 기본 DB가 남아 있으면 해당 파일과 그 옆의 백업을 계속 사용합니다. 새 위치와 기존 위치에 같은 이름의 DB가 모두 존재하면 실행을 멈춥니다. 이 경우 `DeepFlow.cmd --db "DB 전체 경로"`로 사용할 파일을 지정하세요. 실제 자료가 포함된 `data/`의 내용은 Git에서 제외합니다.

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

화면 스타일은 [styles](frontend/styles/)에서 관리합니다. 새 스크립트와 스타일을 추가할 때는 해당 기능 폴더에 넣고 메인 HTML에서 로드하세요. [예전 화면 시안](frontend/archive/)도 따로 볼 수 있습니다.

## 문서와 검증

- [설계](docs/design/)에 초기 요구사항과 설계서가 있습니다. 현재 동작은 [운영 문서](docs/operations/)와 [성능 측정 기록](docs/performance/)을 참고하세요.
- [Python 테스트](tests/backend/)는 저장소 루트에서 서버 의존성이 설치된 Python으로 `python -m unittest discover -s tests/backend -v`를 실행합니다.
- [브라우저 테스트 안내](tests/README.md)에 Node.js와 Chromium 설치 방법이 있습니다. 저장소 루트에서 `node --test tests/frontend/*.test.cjs tests/integration/*.test.cjs`를 실행합니다.
