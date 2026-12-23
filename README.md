# DeepFlow

KPI와 업무를 관리하고, Daily 분석 기록과 Excel 이관 자료를 함께 검색하는 로컬 웹 앱입니다.

## 실행

Windows에서 [DeepFlow.cmd](DeepFlow.cmd)를 실행하면 로컬 서버가 시작되고 브라우저가 열립니다. 첫 실행 전에는 [설치와 이관 안내](src/dailyImporter/README.md)를 참고하세요.

기본 DB는 `src/dailyImporter/deepflow.sqlite3`에 있습니다. 백업은 같은 위치의 `deepflow.sqlite3.backups/`에 보관합니다. 서버 실행 시 `--db`를 지정하면 지정한 파일을 기준으로 저장합니다.

## 기능별 코드

| 기능 | 브라우저 | Python 서버 |
|---|---|---|
| 앱 시작과 통신 | [메인 HTML](ui/DeepFlow_v5.html), [공통 코드](ui/workspace/core/) | [서버](src/dailyImporter/run.py), [API](src/dailyImporter/api_routes.py) |
| 홈·KPI·전체 업무 | [work](ui/workspace/work/) | [업무 관리와 DB](src/dailyImporter/work/) |
| Daily·초안·분석 조건 | [daily](ui/workspace/daily/) | [daily](src/dailyImporter/daily/) |
| 분석 탐색과 이력 비교 | [history](ui/workspace/history/) | [조회와 캐시](src/dailyImporter/daily/history_query.py) |
| 계정·활동 로그·백업 | [admin](ui/workspace/admin/) | [계정과 로그](src/dailyImporter/admin/), [백업 및 복구](src/dailyImporter/backups.py) |
| Excel 이관 | [계정·이관 화면](src/dailyImporter/web/) | [파싱과 승인](src/dailyImporter/migration/), [CLI](src/dailyImporter/import_cli.py) |

화면 스타일은 [styles](ui/workspace/styles/)에서 관리합니다. 새 스크립트와 스타일을 추가할 때는 해당 기능 폴더에 넣고 메인 HTML에서 로드하세요. [이력 비교 예시](ui/DeepFlow_history.html)와 [예전 화면 시안](ui/archive/)도 따로 볼 수 있습니다.

## 문서와 검증

- [설계](docs/design/)에 초기 요구사항과 설계서가 있습니다. 현재 동작은 [운영 문서](docs/operations/)와 [성능 측정 기록](docs/performance/)을 참고하세요.
- [Python 테스트](src/dailyImporter/tests/)는 저장소 루트에서 서버 의존성이 설치된 Python으로 `python -m unittest discover -s src/dailyImporter -v`를 실행합니다.
- [브라우저 테스트 안내](tests/README.md)에 Node.js와 Chromium 설치 방법이 있습니다. 저장소 루트에서 `node --test tests/*.test.cjs`를 실행합니다.
