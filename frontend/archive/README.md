# DeepFlow v6.2 화면 모음

실제 앱에서 가상 자료로 캡처한 16개 화면입니다. 이미지를 클릭하면 원본을 볼 수 있습니다. PC에서는 폴더 전체를 받은 뒤 [index.html](index.html)을 열면 방향키로 화면을 넘기며 검토할 수 있습니다.

[현업 검수 매뉴얼](../../docs/operations/analyst-manual.md) · [화면 설계서](../../docs/design/03_DeepFlow_화면설계서_v3.md) · [이전 시안 v3](DeepFlow_v3_화면시안.html) · [이전 시안 v4](DeepFlow_v4.html)

## 일일 기록

| 홈 | Daily 기록 |
|---|---|
| [![홈](v6.2/home.png)](v6.2/home.png) | [![Daily 기록](v6.2/daily.png)](v6.2/daily.png) |

| 전체 화면 편집 | 임시 저장 |
|---|---|
| [![전체 화면 편집](v6.2/editor.png)](v6.2/editor.png) | [![임시 저장](v6.2/drafts.png)](v6.2/drafts.png) |

## 과제와 업무

| KPI 관리 | KPI 상세 |
|---|---|
| [![KPI 관리](v6.2/kpi.png)](v6.2/kpi.png) | [![KPI 상세](v6.2/project.png)](v6.2/project.png) |

| 전체 업무 | 업무 상세 |
|---|---|
| [![전체 업무](v6.2/tasks.png)](v6.2/tasks.png) | [![업무 상세](v6.2/task.png)](v6.2/task.png) |

## 분석과 재사용

| 분석 탐색 | 기록 비교 |
|---|---|
| [![분석 탐색](v6.2/search.png)](v6.2/search.png) | [![기록 비교](v6.2/compare.png)](v6.2/compare.png) |

| 기간별 이력 | 분석 지식 라이브러리 |
|---|---|
| [![기간별 이력](v6.2/history.png)](v6.2/history.png) | [![분석 지식 라이브러리](v6.2/library.png)](v6.2/library.png) |

## 일정과 운영

| 업무 캘린더 | 팀장 대시보드 |
|---|---|
| [![업무 캘린더](v6.2/calendar.png)](v6.2/calendar.png) | [![팀장 대시보드](v6.2/leader.png)](v6.2/leader.png) |

| Excel 이관 | 설정과 백업 |
|---|---|
| [![Excel 이관](v6.2/import.png)](v6.2/import.png) | [![설정과 백업](v6.2/settings.png)](v6.2/settings.png) |

## 화면 갱신

저장소 루트에서 [테스트 환경](../../tests/README.md)을 준비한 뒤 PowerShell에서 실행합니다. 테스트는 임시 DB를 사용하며 설정 화면의 저장 위치는 예시로 대체합니다. 실행일에 따라 달력과 일정은 달라집니다.

```powershell
$env:DFPY = (Resolve-Path .venv/Scripts/python.exe).Path
$env:PYTHONUTF8 = '1'
$env:DF_ARCHIVE = '1'
$env:DF_SCREENSHOTS = (Resolve-Path frontend/archive/v6.2).Path
node --test --test-name-pattern="shared knowledge" tests/integration/workflow.test.cjs
Remove-Item Env:DF_ARCHIVE, Env:DF_SCREENSHOTS
```

공개 전에는 모든 화면에서 개인 경로와 실제 업무 자료가 없는지 확인합니다.
