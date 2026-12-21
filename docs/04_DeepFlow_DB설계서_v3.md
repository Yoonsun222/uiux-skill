# DeepFlow　04　데이터베이스 설계서 및 ERD

**v3.0 · 2026.12.21 · 사내 PoC 설계안**　2개월 · 개발 1인 · 시범 사용자 5~10명

## 논리 모델

Django ORM과 PostgreSQL을 가정한 구현 초안이다. 물리 DB는 서버 협의 후 결정한다. Daily·검색·기간별 현황은 같은 확정 활동을 조회한다. 초안과 이관 미확정 후보는 별도 저장한다.

```mermaid
erDiagram
    AREA ||--o{ KPI : contains
    AREA ||--o{ TASK : groups
    KPI o|--o{ TASK : owns
    TASK ||--o{ MEMBER : includes
    ACCOUNT ||--o{ MEMBER : joins
    TASK ||--o{ ACTIVITY : records
    ACTIVITY ||--|{ REVISION : preserves
    REVISION ||--o{ PERFORMER : credits
    ACCOUNT ||--o{ PERFORMER : performs
    REVISION ||--o{ CONDITION_GROUP : compares
    CONDITION_GROUP ||--o{ TERM : holds
    VOCAB o|--o{ TERM : identifies
    REVISION ||--o{ EVIDENCE : cites
    FILE_VERSION ||--o{ EVIDENCE : supports
    DOCUMENT ||--|{ FILE_VERSION : versions
    IMPORT_JOB ||--o{ FRAGMENT : splits
    FRAGMENT o|--o{ REVISION : traces
```

그림은 핵심 경로다. 아래 표에 지원 테이블을 포함한다. 모든 테이블은 별도 id 기본키와 created_at 시각을 갖는다. 기본키는 bigint, *_id는 참조 키, *_at은 시간대 포함 시각, *_date는 날짜, *_no는 별도 표기 없으면 정수, *_json은 JSONB다. 문자열은 text, 물음표는 NULL 허용이다. 업무일은 한국 날짜, 감사 시각은 UTC 저장을 제안한다.

| 테이블 | 주요 컬럼 | 제약·용도 |
|---|---|---|
| ACCOUNT | login, display_name, role, active bool, sso_subject? | Django 사용자 모델 확장. login 고유, SSO 전환 후 ID 유지 |
| AREA | name, source_sheet, active bool | 시트 원문과 정규화 명칭 보존 |
| SCOPE | name, export_allowed bool | 승인 전 반출 기본 꺼짐. 영역 분류와 권한 범위는 별도 |
| GRANT_ENTRY | scope_id, account_id, can_export bool | 범위와 계정 조합 고유. 다운로드는 범위와 사용자 양쪽 확인 |
| KPI | area_id, scope_id, kpi_no text, title, start_date, end_date?, background?, request_json?, state, result?, source_fragment_id?, version int | kpi_no 전역 고유. 앞자리 0 보존. 종료일 ≥ 시작일 |
| KPI_OWNER | kpi_id, account_id | 두 값 조합 고유 |
| TASK | area_id, scope_id, kpi_id?, kind, title, objective, state, default_json?, result?, version int | 일반 업무만 KPI 생략. 소속 KPI가 있으면 영역·범위 동일 |
| MEMBER | task_id, account_id, joined_at, left_at? | 활성 참여 중복 금지. 참여 이력 보존 |
| ACTIVITY | task_id, creator_id?, origin, current_no, deleted_at? | 이관 시 원작성자 불명이면 NULL. 이관 실행자와 구별 |
| REVISION | activity_id, rev_no, work_date, category, body, observation?, next_action?, outcome?, issue?, detail_json?, editor_id, fragment_id?, source_author?, date_basis | 활동·버전 고유, 확정 후 불변. detail에 방법·전처리·가설·판단 저장 |
| PERFORMER | revision_id, account_id | 버전별 실제 수행자. 중복 금지 |
| CONDITION_GROUP | revision_id, group_no, mode, label, period_start?, period_end?, data_type?, provenance, source_revision_id? | 버전·그룹 순번 고유. 공통값까지 펼친 실제 비교 단위 |
| TERM | group_id, dimension, vocab_id?, raw_label, parent_term_id? | 호기·PM·Recipe·Step·센서·Lot·Wafer 속성. PM은 같은 그룹 호기 참조 |
| VOCAB | dimension, context_key, name, state, external_key?, canonical_id? | 임시·정식 구분. 외부 ID 없이 생성 가능. 기준명 통합 시 원문 유지 |
| DRAFT | author_id, task_id, activity_id?, client_key, base_no?, payload_json, updated_at | 사용자·클라이언트 키 고유. 개인 작성 중 데이터 |
| REQUEST_LOG | actor_id, request_key, payload_digest, revision_id | 사용자·요청키 고유. 같은 키에 다른 본문을 쓰면 거절 |
| DOCUMENT | scope_id, kpi_id?, task_id?, category, label | KPI·Task 중 한 소속만 허용. Input Sheet 및 최종은 KPI만 |
| FILE_VERSION | document_id, rev_no, storage_key, original_name, digest, uploader_id | 문서·버전 고유. 저장 경로 직접 공개 금지 |
| EVIDENCE | revision_id, file_version_id | 같은 범위이며 해당 과제 또는 업무에 속하는 파일만 참조 |
| IMPORT_JOB | uploader_id, scope_id, file_digest, source_key, parser_version, mapping_json, state | 재시도 시 기존 배치를 재사용. 원본 통합 파일은 지정 이관자 전용 |
| FRAGMENT | job_id, sheet, cell_range, part_no, raw_text, candidate_json, decision, reviewer_id?, reviewed_at?, target_task_id? | 배치·시트·셀·분할번호 고유. 검토 내역은 AUDIT에 추가 |
| AUDIT | actor_id, entity_kind, entity_key, action, reason?, before_json?, after_json?, scope_id? | 생성·수정·상태·열람범위·이관·반출의 변경 증거. 민감 본문 복제 최소화 |

## 저장 계약

- 새 활동은 Task 잠금 및 권한 재확인 후 ACTIVITY, REVISION v1, 조건·참여자·근거, REQUEST_LOG, AUDIT을 한 트랜잭션으로 만든다. 확정 시 초안 삭제까지 함께 커밋한다.
- 기존 활동 수정은 현재 버전과 base_no 비교 후 v+1을 추가한다. 현재 포인터는 같은 활동에서 유효한 버전만 가리키게 한다. 과거 버전 복원도 새 버전으로 남긴다. 재요청 조회는 갱신 충돌 판정보다 먼저 하되 현재 접근 권한을 확인한다.
- KPI·Task는 version 검사와 AUDIT의 이전·이후 값으로 변경을 추적한다. 완료·재개에는 당시 요약과 근거 버전 ID를 남긴다. 상위 KPI가 닫히면 하위 쓰기를 막는다.
- 대량 이관 시 업무·조건·원문 연결 및 조각 반영 표시를 하나의 트랜잭션으로 커밋한다. 두 검토자가 동일 조각을 확정하려 하면 먼저 확정된 결과를 보여 준다.
- 검색 순서는 범위 제한 → 현재 활동 버전 선택 → 조건 그룹 단위 일치 → 활동 ID 중복 제거 → 정렬 및 페이지 분할이다. 작성자, 실제 수행자, 참여자 필터를 분리한다.
- 권장 인덱스는 TASK(kpi_id,state), MEMBER(account_id,task_id), ACTIVITY(task_id,current_no), REVISION(work_date,activity_id), TERM(dimension,vocab_id,group_id), FRAGMENT(job_id,decision)이다. 자유문 검색은 표본으로 응답시간을 측정한 후 인덱스를 결정한다.

## 합성 저장 예시

```json
{"task_id":41,"base_no":1,"request_key":"demo-41-r2","work_date":"2026-12-21","category":"분석","body":"동일 Step에서 두 Recipe를 비교","performer_ids":[3,5],"groups":[{"mode":"recipe","equipment":"E1","pm":["P1"],"recipe":"A","step":["15"],"sensor":["RF Power"]},{"mode":"recipe","equipment":"E1","pm":["P1"],"recipe":"B","step":["15"],"sensor":["RF Power"]}]}
```

이 예시의 task_id는 내부 키다. KPI No.와 혼용하지 않는다. 각 그룹을 같은 버전 아래 별도 행으로 저장한다. 요청 본문에 작성자나 수정자 ID가 들어와도 세션에서 확정한다.

---

[01 기능명세서](01_DeepFlow_기능명세서_v3.md) · [02 요구사항정의서](02_DeepFlow_요구사항정의서_v3.md) · [03 화면설계서](03_DeepFlow_화면설계서_v3.md) · [05 Excel이관설계서](05_DeepFlow_Excel이관설계서_v3.md) · [06 PoC개발계획서](06_DeepFlow_PoC개발계획서_v3.md) · [07 협의체크리스트](07_DeepFlow_협의체크리스트_v3.md) · [08 테스트시나리오](08_DeepFlow_테스트시나리오_v3.md)
