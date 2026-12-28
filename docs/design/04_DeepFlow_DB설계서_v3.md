# DeepFlow　04　데이터베이스 설계서 및 ERD

**v3.1 · 2026.12.28 · 구현 기준 79bf9f6**　[현업 검수 매뉴얼](../operations/analyst-manual.md) · [시범 운영 계획](06_DeepFlow_PoC개발계획서_v3.md)

## 운영 데이터 구조

Python 앱은 SQLite 파일을 사용한다. 아래 표는 주요 저장 경로를 요약한다. 실제 열과 이전 버전 보완 처리는 [DB 초기화](../../backend/database/connection.py), [계정](../../backend/admin/accounts.py), [팀 기능](../../backend/work/team.py)을 따른다.

```mermaid
erDiagram
    kpi o|--o{ task : groups
    account ||--o{ task_member : joins
    task ||--o{ task_member : includes
    account ||--o{ workspace_draft : owns
    task o|--o{ workspace_record : records
    workspace_record ||--o{ workspace_record_history : changes
    batch ||--o{ fragment : splits
    fragment o|--o| revision : traces
    task ||--o{ activity : links
    activity ||--o{ revision : versions
    revision ||--o{ condition_term : indexes
    task ||--o| task_schedule : schedules
    task ||--o{ task_comment : receives
    task ||--o{ knowledge_case : documents
    account ||--o| dashboard_access : grants
```

## 저장 계약과 확인 기준

| 경로 | 키와 데이터 | 점검할 사항 |
|---|---|---|
| 계정·참여 | account의 login과 name 각각 고유, task_member는 account_id와 task_id 조합 | 역할·영역·참여를 각각 확인한다. dashboard_access는 추가 열람 권한이다. |
| 과제·업무 | kpi.no는 문자열, task.id는 정수, task.kpi_no는 선택 | 일반 업무는 KPI 연결이 없다. work_profile에는 기본값과 삭제 표시가 있다. |
| 개인 초안 | workspace_draft의 draft_id, account_id, area, version, payload | 계정과 영역별로 구분하고 버전 충돌, 발행 후 남은 초안 내용을 확인한다. |
| 확정 Daily | workspace_record.draft_id 고유, work_date와 JSON 문자열 payload | 재시도 시 중복 발행을 확인한다. 수정 이력은 workspace_record_history의 record_id·version, previous_payload·reason으로 추적한다. |
| Excel 원본 | batch.digest 고유, daily와 ledger는 BLOB, fragment는 배치·시트·셀·조각 번호 조합 고유 | fragment.decision과 audit에서 원문 판정을 확인한다. 동일 내용의 다른 파일은 별도 검토한다. |
| 이관 이력 | activity → revision → condition_term, revision_owner, revision_kpi | revision은 활동별 버전이 고유하다. fragment_id로 원문을 찾는다. |
| 첨부 | evidence의 kind·ref와 content BLOB, evidence_meta의 series·version | 동일 계열 내 버전 중복을 막는다. 복원 뒤 실제 파일 내용과 열람 범위까지 확인한다. |
| 일정·지식 | task_schedule의 start_on·expected_end_on, knowledge_case의 source·source_version | 시작일이 마감일보다 늦을 수 없다. 원문별 사례는 한 건이며 등록 당시 버전과 최신 버전을 대조한다. |
| 팀 운영 | task_comment의 mention·seen, weekly_setting과 weekly_delivery, monthly_progress | 수신자·영역·주 시작일별 전달 이력과 KPI별 월간 집계를 확인한다. |

## 조회와 복구 예시

[통합 이력](../../backend/daily/daily_records.py)에서 웹 기록의 activity_id는 음수, 이관 기록은 양수다. 웹 기록 41과 이관 활동 41은 각각 -41과 41이다. 검색 비교와 지식 사례 연결 시 부호를 유지한다. KPI 번호와도 구분한다.

[한 셀 복사](../../frontend/daily/daily-copy.js)는 브라우저가 개인 초안과 작성자명이 일치하는 확정 Daily를 조합한다. 복사 자체로 DB에 새 활동을 추가하지 않는다.

백업에는 원본과 첨부가 포함될 수 있다. 별도 환경에서 복구한 다음 계정별 열람, 초안과 확정본, 이관 원문 좌표, 첨부 버전, 지식 사례 연결을 표본으로 비교한다. 운영 데이터와 백업은 공개 저장소에 올리지 않는다.

---

[01 기능명세서](01_DeepFlow_기능명세서_v3.md) · [02 요구사항정의서](02_DeepFlow_요구사항정의서_v3.md) · [03 화면설계서](03_DeepFlow_화면설계서_v3.md) · [05 Excel이관설계서](05_DeepFlow_Excel이관설계서_v3.md) · [06 PoC개발계획서](06_DeepFlow_PoC개발계획서_v3.md) · [07 협의체크리스트](07_DeepFlow_협의체크리스트_v3.md) · [08 테스트시나리오](08_DeepFlow_테스트시나리오_v3.md)
