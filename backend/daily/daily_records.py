import json
from backend.work.evidence import add_files, file_manifest
from datetime import date

from backend.database.connection import immediate_transaction, dump
from backend.daily.conditions import record_conditions
from backend.work.profiles import require_active
from backend.admin.activity_log import record_event
from backend.work.management import management_event
from backend.daily.workspace_drafts import DraftConflict, consume_draft, valid_draft_id


def same_submission(existing, work_date, task_id, record, change_plan):
    if (existing["work_date"], existing["task_id"]) != (work_date, task_id):
        return False
    saved = json.loads(existing["payload"])
    # Older rows lack this flag. Never infer a plan change from a retry.
    if saved.pop("change_plan", False) != change_plan:
        return False
    submitted = record.copy()
    if task_id is not None:
        # Task titles and inherited plans are server snapshots, not user edits.
        submitted["task"] = saved["task"]
        if not change_plan:
            submitted["next_action"] = saved["next_action"]
    return saved == submitted


def save_workspace_records(db, rows, user=None):
    if not isinstance(rows, list) or not rows:
        raise ValueError("저장할 기록을 선택하세요.")
    prepared = []
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("기록 형식을 확인하세요.")
        draft_id = row.get("draft_id", "")
        if not valid_draft_id(draft_id):
            raise ValueError("초안 번호를 확인하세요.")
        work_date = row.get("work_date")
        if not isinstance(work_date, str) or date.fromisoformat(work_date).isoformat() != work_date:
            raise ValueError("업무일을 확인하세요.")
        fields = ("task", "body", "result", "next_action", "author", "owners", "method", "memo", "url", "kind")
        record = {key: row.get(key, "") for key in fields}
        if any(not isinstance(value, str) for value in record.values()) or any(
            not record[key].strip() for key in ("task", "body")
        ):
            raise ValueError("업무와 수행 내용을 확인하세요.")
        if row.get("files"):
            record["files"] = file_manifest(row["files"])
        record.update(record_conditions(row))
        task_id = row.get("task_id")
        if task_id is not None and (type(task_id) is not int or task_id < 1):
            raise ValueError("연결할 업무를 확인하세요.")
        prepared.append((draft_id, work_date, record, task_id, row.get("change_plan") is True,
                         row.get("draft_version"), row.get("files", []), row.get("previous_plan")))
    inserted = 0
    with immediate_transaction(db):
        for draft_id, work_date, record, task_id, change_plan, version, files, previous_plan in prepared:
            existing = db.execute(
                "SELECT work_date,task_id,payload FROM workspace_record WHERE draft_id=?", (draft_id,)
            ).fetchone()
            if existing:
                if not same_submission(existing, work_date, task_id, record, change_plan):
                    raise DraftConflict("이미 다른 내용으로 저장된 초안이 있어요. 이번 요청은 취소했고 초안은 유지했습니다. 저장된 기록을 확인하세요.")
                continue
            if user is not None:
                consume_draft(db, user, draft_id, version)
            record["change_plan"] = change_plan
            if task_id is not None:
                task = db.execute(
                    "SELECT t.*,k.closed_on FROM task t LEFT JOIN kpi k ON t.kpi_no=k.no WHERE t.id=?", (task_id,)
                ).fetchone()
                if task is None:
                    raise ValueError("연결할 KPI 업무를 찾을 수 없어요.")
                require_active(db,task["kpi_no"],task_id)
                if task["closed_on"] or task["status"] == "완료":
                    raise ValueError("종료한 KPI 또는 완료한 업무를 재개한 뒤 기록하세요.")
                if change_plan and previous_plan is not None and previous_plan != (task["next_plan"] or ""):
                    raise DraftConflict("다른 사용자가 다음 계획을 변경했습니다. 최신 업무 계획을 확인한 뒤 다시 확정하세요.")
                record["task"] = task["title"]
                if not change_plan:
                    record["next_action"] = task["next_plan"]
                if change_plan or task["status"] == "미착수":
                    next_status = "진행 중" if task["status"] == "미착수" else task["status"]
                    db.execute("UPDATE task SET next_plan=?,status=? WHERE id=?",
                               (record["next_action"], next_status, task_id))
                    record_event(db,"업무",record["author"],"Daily 업무 반영",f"#{task_id} {task['title']}",
                                 {"상태":task["status"],"다음 계획":task["next_plan"]},
                                 {"상태":next_status,"다음 계획":record["next_action"]})
                    management_event(db, "task", task_id, "Daily 저장", record["author"], {
                        "status": next_status, "next_plan": record["next_action"],
                    })
            saved = db.execute(
                "INSERT INTO workspace_record(draft_id,work_date,payload,task_id) VALUES(?,?,?,?)",
                (draft_id, work_date, dump(record), task_id),
            )
            add_files(db,"activity",saved.lastrowid,files,record["author"])
            record_event(db,"Daily",record["author"],"Daily 확정",
                         f"#{saved.lastrowid} {work_date} · {record['task']}")
            inserted += 1
    return {"saved": inserted, "unchanged": len(prepared) - inserted}


def workspace_record_versions(db, record_id):
    return [
        dict(version=row["version"], reason=row["reason"], editor=row["editor"], changed_at=row["changed_at"],
             previous=json.loads(row["previous_payload"]))
        for row in db.execute(
            "SELECT version, previous_payload, reason, editor, changed_at FROM workspace_record_history "
            "WHERE record_id=? ORDER BY version DESC", (record_id,)
        )
    ]


def revise_workspace_record(db, data):
    record_id, expected = data.get("id"), data.get("version")
    body, result, reason = (data.get(key) for key in ("body", "result", "reason"))
    if type(record_id) is not int or record_id < 1 or type(expected) is not int or expected < 1:
        raise ValueError("기록 번호와 버전을 확인하세요.")
    if not all(isinstance(value, str) for value in (body, result, reason)) or not body.strip() or not reason.strip():
        raise ValueError("수행 내용과 수정 사유를 입력하세요.")
    with immediate_transaction(db):
        row = db.execute(
            "SELECT r.payload,t.status,k.closed_on FROM workspace_record r "
            "LEFT JOIN task t ON t.id=r.task_id LEFT JOIN kpi k ON k.no=t.kpi_no WHERE r.id=?", (record_id,)
        ).fetchone()
        if row is None:
            raise ValueError("수정할 기록을 찾을 수 없어요.")
        if row["closed_on"] or row["status"] == "완료":
            raise ValueError("종료한 KPI 또는 완료한 업무를 재개한 뒤 기록을 수정하세요.")
        version = db.execute(
            "SELECT COALESCE(MAX(version), 1) FROM workspace_record_history WHERE record_id=?",
            (record_id,),
        ).fetchone()[0]
        if expected != version:
            conflict = DraftConflict("다른 화면에서 이미 수정했어요. 최신 기록과 비교하세요.")
            current = json.loads(row["payload"])
            conflict.latest = dict(version=version,body=current["body"],result=current.get("result",""))
            raise conflict
        record = json.loads(row["payload"])
        if record.get("body") == body and record.get("result") == result:
            raise ValueError("변경한 내용이 없어요.")
        record_event(db,"Daily",data.get("editor"),"Daily 정정",f"#{record_id} {record['task']} · v{version+1}",
                     {"수행 내용":record["body"],"결과":record.get("result","")},
                     {"수행 내용":body,"결과":result},reason)
        record.update(body=body, result=result)
        db.execute(
            "INSERT INTO workspace_record_history(record_id,version,previous_payload,reason,editor) VALUES(?,?,?,?,?)",
            (record_id, version + 1, row["payload"], reason.strip(), data.get("editor")),
        )
        db.execute("UPDATE workspace_record SET payload=? WHERE id=?", (dump(record), record_id))
    return {"version": version + 1}


def workspace_history(db, work_date=None, *, ids=None, task=None, area="*"):
    def filters(alias, identity, task_column, area_column, sign):
        clauses, args = [], []
        for column, value in ((alias+".work_date", work_date), (task_column, task),
                              (area_column, None if area == "*" else area)):
            if value is not None:
                clauses.append(column+"=?")
                args.append(value)
        if ids is not None:
            keys = [key*sign for key in ids if key*sign > 0]
            if not keys:
                return "0", []
            clauses.append(identity+" IN ("+",".join("?" for _ in keys)+")")
            args.extend(keys)
        return " AND ".join(clauses) or "1", args

    where, args = filters("d", "d.activity_id", "a.task_id", "d.area", 1)
    imported = [
        dict(row, origin="이관", conditions=json.loads(row["conditions"]))
        for row in db.execute(
            "SELECT d.*, a.task_id FROM daily_people d JOIN activity a ON a.id=d.activity_id "
            f"WHERE {where} ORDER BY d.activity_id DESC", args
        )
    ]
    where, args = filters("r", "r.id", "r.task_id", "t.area", -1)
    native = [
        dict(json.loads(row["payload"]), origin="Daily", activity_id=-row["id"],
             work_date=row["work_date"], version=row["version"], task_id=row["task_id"],
             kpi_no=row["kpi_no"], area=row["area"])
        for row in db.execute(
            "SELECT r.*, COALESCE((SELECT MAX(h.version) FROM workspace_record_history h "
            "WHERE h.record_id=r.id), 1) AS version, t.kpi_no, t.area FROM workspace_record r "
            f"LEFT JOIN task t ON t.id=r.task_id WHERE {where} ORDER BY r.id DESC", args
        )
    ]
    return sorted(native + imported, key=lambda row: row["work_date"], reverse=True)
