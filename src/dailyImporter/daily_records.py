import json, re
from datetime import date

from database import dump
from management import management_event


class DraftConflict(ValueError):
    """The same draft was already committed with different content."""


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
        if not isinstance(draft_id, str) or not re.fullmatch(r"[a-z0-9-]{1,80}", draft_id):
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
        conditions = row.get("conditions", {})
        if not isinstance(conditions, dict) or any(not isinstance(value, str) for value in conditions.values()):
            raise ValueError("분석 조건을 확인하세요.")
        record["conditions"] = conditions
        record["mode"] = row.get("mode")
        if record["mode"] not in (None, 0, 1, 2, 3):
            raise ValueError("분석 유형을 확인하세요.")
        task_id = row.get("task_id")
        if task_id is not None and (type(task_id) is not int or task_id < 1):
            raise ValueError("연결할 업무를 확인하세요.")
        prepared.append((draft_id, work_date, record, task_id, row.get("change_plan") is True))
    inserted = 0
    with db:
        db.execute("BEGIN IMMEDIATE")
        for row, (draft_id, work_date, record, task_id, change_plan) in zip(rows, prepared):
            existing = db.execute(
                "SELECT work_date,task_id,payload FROM workspace_record WHERE draft_id=?", (draft_id,)
            ).fetchone()
            if existing:
                if not same_submission(existing, work_date, task_id, record, change_plan):
                    raise DraftConflict("이미 다른 내용으로 저장된 초안이 있어요. 이번 요청은 취소했고 초안은 유지했습니다. 저장된 기록을 확인하세요.")
                continue
            if user is not None:
                version = row.get("draft_version")
                if version is not None:
                    removed = db.execute("""
                        UPDATE workspace_draft SET payload=NULL,version=version+1
                        WHERE draft_id=? AND account_id=? AND area=? AND version=? AND payload IS NOT NULL""",
                        (draft_id, user["id"], user["area"], version))
                    if removed.rowcount != 1:
                        raise DraftConflict("다른 탭에서 변경하거나 삭제한 초안입니다.")
                elif db.execute("SELECT 1 FROM workspace_draft WHERE draft_id=?", (draft_id,)).fetchone():
                    raise DraftConflict("초안 버전을 확인할 수 없습니다. 새로고침하세요.")
            record["change_plan"] = change_plan
            if task_id is not None:
                task = db.execute(
                    "SELECT t.*,k.closed_on FROM task t JOIN kpi k ON t.kpi_no=k.no WHERE t.id=?", (task_id,)
                ).fetchone()
                if task is None:
                    raise ValueError("연결할 KPI 업무를 찾을 수 없어요.")
                if task["closed_on"] or task["status"] == "완료":
                    raise ValueError("종료한 KPI 또는 완료한 업무를 재개한 뒤 기록하세요.")
                record["task"] = task["title"]
                if not change_plan:
                    record["next_action"] = task["next_plan"]
                if change_plan or task["status"] == "미착수":
                    next_status = "진행 중" if task["status"] == "미착수" else task["status"]
                    db.execute("UPDATE task SET next_plan=?,status=? WHERE id=?",
                               (record["next_action"], next_status, task_id))
                    management_event(db, "task", task_id, "Daily 저장", record["author"], {
                        "status": next_status, "next_plan": record["next_action"],
                    })
            db.execute(
                "INSERT INTO workspace_record(draft_id,work_date,payload,task_id) VALUES(?,?,?,?)",
                (draft_id, work_date, dump(record), task_id),
            )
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
    with db:
        db.execute("BEGIN IMMEDIATE")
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
            raise ValueError("다른 화면에서 이미 수정했어요. 기록을 새로고침한 뒤 다시 시도하세요.")
        record = json.loads(row["payload"])
        if record.get("body") == body and record.get("result") == result:
            raise ValueError("변경한 내용이 없어요.")
        record.update(body=body, result=result)
        db.execute(
            "INSERT INTO workspace_record_history(record_id,version,previous_payload,reason,editor) VALUES(?,?,?,?,?)",
            (record_id, version + 1, row["payload"], reason.strip(), data.get("editor")),
        )
        db.execute("UPDATE workspace_record SET payload=? WHERE id=?", (dump(record), record_id))
    return {"version": version + 1}


def workspace_history(db, work_date=None):
    imported = [
        dict(row, origin="이관", conditions=json.loads(row["conditions"]))
        for row in db.execute(
            "SELECT d.*, a.task_id FROM daily_people d JOIN activity a ON a.id=d.activity_id "
            "WHERE (? IS NULL OR d.work_date=?) ORDER BY d.activity_id DESC", (work_date, work_date)
        )
    ]
    native = [
        dict(json.loads(row["payload"]), origin="Daily", activity_id=-row["id"],
             work_date=row["work_date"], version=row["version"], task_id=row["task_id"],
             kpi_no=row["kpi_no"], area=row["area"])
        for row in db.execute(
            "SELECT r.*, COALESCE((SELECT MAX(h.version) FROM workspace_record_history h "
            "WHERE h.record_id=r.id), 1) AS version, t.kpi_no, t.area FROM workspace_record r "
            "LEFT JOIN task t ON t.id=r.task_id WHERE (? IS NULL OR r.work_date=?) ORDER BY r.id DESC",
            (work_date, work_date)
        )
    ]
    return sorted(native + imported, key=lambda row: row["work_date"], reverse=True)
