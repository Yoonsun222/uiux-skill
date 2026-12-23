import json
from datetime import date

from backend.database.connection import immediate_transaction, dump
from backend.admin.activity_log import record_event
from backend.migration.extract import clean, day, numbers


def list_workspace_tasks(db):
    return [
        dict(row)
        for row in db.execute(
            "SELECT t.*,k.title AS kpi_title,k.closed_on "
            "FROM task t LEFT JOIN kpi k ON k.no=t.kpi_no ORDER BY t.title,t.id"
        )
    ]


def list_kpis(db):
    kpis = {
        row["no"]: dict(row, tasks=[])
        for row in db.execute("SELECT no,area,title,description,assignee,due_on,priority,closed_on,closure_summary FROM kpi ORDER BY no")
    }
    for task in db.execute("SELECT id,kpi_no,title,status,assignee,next_plan,completion FROM task WHERE kpi_no IS NOT NULL ORDER BY id"):
        if task["kpi_no"] in kpis:
            kpis[task["kpi_no"]]["tasks"].append(dict(task))
    return list(kpis.values())


TASK_STATES = ("미착수", "진행 중", "대기", "완료")


def management_history(db, kind, identity):
    if kind == "task":
        field = "task_id"
    elif kind == "kpi":
        field = "kpi_no"
    else:
        raise ValueError("이력 종류를 확인하세요.")
    return [dict(row, detail=json.loads(row["detail"])) for row in db.execute(
        f"SELECT action,actor,detail,created_at FROM management_event WHERE {field}=? ORDER BY id DESC",
        (identity,),
    )]


def management_event(db, kind, identity, action, actor, detail):
    field = "task_id" if kind == "task" else "kpi_no"
    db.execute(
        f"INSERT INTO management_event({field},action,actor,detail) VALUES(?,?,?,?)",
        (identity, action, actor, dump(detail)),
    )


def save_task_management(db, data):
    identity = data.get("id")
    status = data.get("status")
    assignee, plan, summary, reason, actor = (
        clean(data.get(field)) for field in ("assignee", "next_plan", "completion", "reason", "actor")
    )
    if type(identity) is not int or status not in TASK_STATES or not actor:
        raise ValueError("업무, 상태, 작성자를 확인하세요.")
    if len(assignee) > 80 or len(plan) > 4000 or len(summary) > 4000 or len(reason) > 1000:
        raise ValueError("입력 길이를 확인하세요.")
    with immediate_transaction(db):
        task = db.execute(
            "SELECT t.*,k.closed_on FROM task t LEFT JOIN kpi k ON k.no=t.kpi_no WHERE t.id=?",
            (identity,),
        ).fetchone()
        if not task:
            raise ValueError("업무를 찾을 수 없어요.")
        if task["closed_on"]:
            raise ValueError("KPI를 재개한 뒤 업무를 수정하세요.")
        old_status = task["status"]
        if old_status == "완료":
            if status != "진행 중" or not reason:
                raise ValueError("완료 업무는 재개 사유를 입력하고 진행 중으로 바꾸세요.")
            action = "업무 재개"
        elif status == "완료":
            if not summary:
                raise ValueError("완료 결과 요약을 입력하세요.")
            action = "업무 완료"
        elif status == "대기" and old_status != status:
            if not reason:
                raise ValueError("대기 사유를 입력하세요.")
            action = "업무 대기"
        else:
            action = "업무 수정"
        completion = summary if status == "완료" else ""
        detail = {"status": status, "assignee": assignee, "next_plan": plan, "completion": completion, "reason": reason}
        if not reason and all(task[key] == detail[key] for key in ("status", "assignee", "next_plan", "completion")):
            return {"id": identity}
        db.execute("UPDATE task SET status=?,assignee=?,next_plan=?,completion=? WHERE id=?",
                   (status, assignee, plan, completion, identity))
        management_event(db, "task", identity, action, actor, detail)
        labels = {"status":"상태","assignee":"담당자","next_plan":"다음 계획","completion":"완료 요약"}
        record_event(db,"업무",actor,action,f"#{identity} {task['title']}",
                     {v:task[k] for k,v in labels.items()}, {v:detail[k] for k,v in labels.items()},reason)
    return {"id": identity}


def kpi_plan(data, previous=None):
    defaults = previous if previous is not None else {"assignee": "", "due_on": "", "priority": "보통"}
    plan = {}
    for field in ("assignee", "due_on", "priority"):
        value = data.get(field, defaults[field])
        if not isinstance(value, str):
            raise ValueError("KPI 담당자, 목표 기한, 우선순위를 확인하세요.")
        plan[field] = value.strip()
    if len(plan["assignee"]) > 100 or plan["priority"] not in ("높음", "보통", "낮음"):
        raise ValueError("담당자는 100자까지 입력하고 우선순위는 높음, 보통, 낮음 중에서 선택하세요.")
    due = plan["due_on"]
    if due:
        try:
            if date.fromisoformat(due).isoformat() != due:
                raise ValueError()
        except ValueError:
            raise ValueError("목표 기한을 YYYY-MM-DD 형식의 유효한 날짜로 입력하세요.") from None
    return plan


def save_kpi_management(db, data):
    no, action, actor = (clean(data.get(field)) for field in ("no", "action", "actor"))
    if not no or not actor or action not in ("edit", "close", "reopen"):
        raise ValueError("KPI, 변경 유형, 작성자를 확인하세요.")
    with immediate_transaction(db):
        row = db.execute("SELECT * FROM kpi WHERE no=?", (no,)).fetchone()
        if not row:
            raise ValueError("KPI를 찾을 수 없어요.")
        if action == "reopen":
            reason = clean(data.get("reason"))
            if not row["closed_on"] or not reason or len(reason) > 1000:
                raise ValueError("종료 상태와 재개 사유를 확인하세요.")
            db.execute("UPDATE kpi SET closed_on=NULL,closure_summary='' WHERE no=?", (no,))
            management_event(db, "kpi", no, "KPI 재개", actor, {"reason": reason})
        elif row["closed_on"]:
            raise ValueError("KPI를 재개한 뒤 수정하세요.")
        elif action == "edit":
            title, description = (clean(data.get(field)) for field in ("title", "description"))
            if not title or len(title) > 200 or len(description) > 4000:
                raise ValueError("KPI 제목과 설명을 확인하세요.")
            details = {"title": title, "description": description, **kpi_plan(data, row)}
            db.execute("UPDATE kpi SET title=:title,description=:description,assignee=:assignee,"
                       "due_on=:due_on,priority=:priority WHERE no=:no", dict(details, no=no))
            management_event(db, "kpi", no, "KPI 수정", actor, details)
        else:
            closed_on, summary = (clean(data.get(field)) for field in ("closed_on", "closure_summary"))
            if not summary or len(summary) > 4000 or not closed_on or day(closed_on) != closed_on:
                raise ValueError("종료일과 결과 요약을 입력하세요.")
            unfinished = [r[0] for r in db.execute(
                "SELECT title FROM task WHERE kpi_no=? AND status<>'완료' ORDER BY id", (no,)
            )]
            if unfinished:
                raise ValueError("미완료 업무를 먼저 정리하세요: " + ", ".join(unfinished))
            db.execute("UPDATE kpi SET closed_on=?,closure_summary=? WHERE no=?", (closed_on, summary, no))
            management_event(db, "kpi", no, "KPI 종료", actor, {"closed_on": closed_on, "closure_summary": summary})
        labels = {"title":"제목","description":"설명","assignee":"담당자","priority":"우선순위",
                  "due_on":"목표일","closed_on":"종료일","closure_summary":"종료 요약"}
        current = db.execute("SELECT * FROM kpi WHERE no=?", (no,)).fetchone()
        record_event(db,"KPI",actor,{"edit":"KPI 수정","close":"KPI 종료","reopen":"KPI 재개"}[action],
                     f"#{no} {current['title']}",{v:row[k] for k,v in labels.items()},
                     {v:current[k] for k,v in labels.items()},data.get("reason"))
    return {"no": no}


def add_kpi_task(db, data, creator=None, actor=None):
    if not isinstance(data, dict):
        raise ValueError("업무 정보를 확인하세요.")
    no, title = data.get("kpi_no"), data.get("title")
    if not isinstance(no, str) or not isinstance(title, str) or not title.strip():
        raise ValueError("KPI와 업무명을 입력하세요.")
    title = title.strip()
    if len(title) > 200:
        raise ValueError("업무명은 200자까지 입력할 수 있어요.")
    with db:
        inserted = db.execute(
            "INSERT INTO task(area,kpi_no,title) "
            "SELECT area,no,? FROM kpi WHERE no=? AND closed_on IS NULL "
            "ON CONFLICT(area,kpi_no,title) DO NOTHING",
            (title, no),
        )
        if inserted.rowcount != 1:
            kpi = db.execute("SELECT closed_on FROM kpi WHERE no=?", (no,)).fetchone()
            if kpi is None:
                raise ValueError("연결할 KPI를 찾을 수 없어요.")
            if kpi["closed_on"]:
                raise ValueError("종료한 KPI를 재개한 뒤 업무를 추가하세요.")
            raise ValueError("이 KPI에 이미 같은 이름의 업무가 있어요.")
        if creator is not None:
            db.execute("INSERT INTO task_member VALUES(?,?)", (creator, inserted.lastrowid))
        record_event(db,"업무",actor,"업무 등록",f"#{inserted.lastrowid} {title}",after={"KPI 번호":no})
    return {"id": inserted.lastrowid, "kpi_no": no, "title": title}


def add_kpi(db, data, actor=None):
    if not isinstance(data, dict):
        raise ValueError("KPI 정보를 확인하세요.")
    raw_no, area, title = (data.get(field) for field in ("no", "area", "title"))
    if not all(isinstance(value, str) and value.strip() for value in (raw_no, area, title)):
        raise ValueError("KPI 번호, 업무 영역, 제목을 모두 입력하세요.")
    identifiers = numbers(raw_no)
    if len(identifiers) != 1 or len(identifiers[0]) > 40:
        raise ValueError("KPI 번호를 하나만 입력하세요. 최대 40자입니다.")
    no = identifiers[0]
    area, title = area.strip(), title.strip()
    if len(area) > 100 or len(title) > 200:
        raise ValueError("업무 영역은 100자, 제목은 200자까지 입력할 수 있어요.")
    plan = kpi_plan(data)
    with db:
        inserted = db.execute(
            "INSERT INTO kpi(no,area,title,source,assignee,due_on,priority) "
            "VALUES(?,?,?,?,?,?,?) ON CONFLICT(no) DO NOTHING",
            (no, area, title, dump({"source": "KPI 관리", "title": title}),
             plan["assignee"], plan["due_on"], plan["priority"]),
        )
        if inserted.rowcount != 1:
            raise ValueError("이미 등록된 KPI 번호예요.")
        record_event(db,"KPI",actor,"KPI 등록",f"#{no} {title}",after={"영역":area,"담당자":plan["assignee"]})
    return {"no": no, "area": area, "title": title}
