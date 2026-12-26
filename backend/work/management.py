import json
from contextlib import nullcontext
import re
from backend.work.evidence import add_files
from datetime import date

from backend.database.connection import immediate_transaction, dump
from backend.admin.activity_log import record_event
from backend.migration.extract import clean, day, numbers


from backend.work.profiles import decorate, profiles, profile, require_active, save_defaults


TASK_QUERY = """SELECT t.*, k.title AS kpi_title, k.closed_on,
    COALESCE((SELECT purpose FROM task_purpose WHERE task_id=t.id),'') AS purpose,
    COALESCE(s.start_on,'') AS start_on, COALESCE(s.expected_end_on,'') AS expected_end_on
    FROM task t LEFT JOIN kpi k ON k.no=t.kpi_no
    LEFT JOIN task_schedule s ON s.task_id=t.id """
SCHEDULE_LABELS = {"start_on":"업무 시작일", "expected_end_on":"예상 종료일"}


def save_schedule(db, task_id, data, previous=None):
    before = {key: previous[key] if previous else "" for key in SCHEDULE_LABELS}
    dates = {}
    for key, label in SCHEDULE_LABELS.items():
        value = data.get(key, before[key])
        if not isinstance(value, str) or (value and day(value) != value):
            raise ValueError(f"{label}을 YYYY-MM-DD 형식의 유효한 날짜로 입력하세요.")
        dates[key] = value
    if dates["start_on"] and dates["expected_end_on"] and dates["start_on"] > dates["expected_end_on"]:
        raise ValueError("예상 종료일은 업무 시작일과 같거나 이후여야 합니다.")
    if dates == before:
        return {}
    db.execute("""INSERT INTO task_schedule(task_id,start_on,expected_end_on) VALUES(?,?,?)
                  ON CONFLICT(task_id) DO UPDATE SET start_on=excluded.start_on,
                  expected_end_on=excluded.expected_end_on""",
               (task_id, dates["start_on"], dates["expected_end_on"]))
    return dates


def activity_counts(db):
    """Confirmed activities per task, from Daily and approved imports."""
    return dict(db.execute("""SELECT task_id,SUM(n) FROM (
        SELECT task_id,COUNT(*) AS n FROM workspace_record WHERE task_id IS NOT NULL GROUP BY task_id
        UNION ALL SELECT task_id,COUNT(*) FROM activity WHERE task_id IS NOT NULL GROUP BY task_id)
        GROUP BY task_id""").fetchall())


def list_workspace_tasks(db, *, trash=False):
    index = profiles(db)
    counts = activity_counts(db)
    rows = db.execute(TASK_QUERY + "ORDER BY t.title,t.id")
    return [dict(item, activities=counts.get(item["id"],0)) for row in rows
            if (item := decorate(row,index,"task"))["deleted"] == trash and not item["parent_deleted"]]


def list_kpis(db, *, trash=False):
    index = profiles(db)
    counts = activity_counts(db)
    kpis = {}
    for row in db.execute("SELECT no,area,title,description,assignee,due_on,priority,closed_on,closure_summary,source FROM kpi ORDER BY no"):
        item = decorate(row,index,"kpi")
        source = json.loads(item.pop("source") or "{}")
        if isinstance(source,dict) and source.get("source") == "KPI 관리":
            item.update({k:source.get(k, "") for k in ("quarter","registered","input_path","initial_status")})
        if item["deleted"] == trash:
            kpis[row["no"]] = dict(item,tasks=[])
    for row in db.execute(TASK_QUERY + "WHERE t.kpi_no IS NOT NULL ORDER BY t.id"):
        if row["kpi_no"] in kpis:
            item = decorate(row,index,"task")
            if not item["deleted"]:
                kpis[row["kpi_no"]]["tasks"].append(dict(item, activities=counts.get(item["id"],0)))
    return list(kpis.values())


def change_visibility(db, kind, ref, deleted, user):
    if type(deleted) is not bool or kind not in ("kpi","task"):
        raise ValueError("삭제 또는 복원할 항목을 확인하세요.")
    task = kind == "task"
    if (task and type(ref) is not int) or (not task and not isinstance(ref,str)):
        raise ValueError("항목 번호를 확인하세요.")
    with immediate_transaction(db):
        sql = "SELECT * FROM task WHERE id=?" if task else "SELECT * FROM kpi WHERE no=?"
        row = db.execute(sql,(ref,)).fetchone()
        if not row or user["area"] not in ("*",row["area"]):
            raise PermissionError()
        if user["role"] != "관리자":
            allowed = (db.execute("SELECT 1 FROM task_member WHERE task_id=? AND account_id=?",
                                  (ref,user["id"])).fetchone() if task else row["assignee"]==user["name"])
            if user["role"] != "작성자" or not allowed:
                raise PermissionError()
        if task:
            require_active(db,row["kpi_no"])
            parent = db.execute("SELECT closed_on FROM kpi WHERE no=?", (row["kpi_no"],)).fetchone()
            if not deleted and parent and parent[0] and row["status"] != "완료":
                raise ValueError("종료한 KPI를 재개한 뒤 업무를 복원하세요.")
        if profile(db,kind,ref)[1] != deleted:
            db.execute("""INSERT INTO work_profile(kind,ref,deleted) VALUES(?,?,?)
                          ON CONFLICT(kind,ref) DO UPDATE SET deleted=excluded.deleted""",
                       (kind,str(ref),deleted))
            category = "업무" if task else "KPI"
            action = category + (" 삭제" if deleted else " 복원")
            management_event(db,kind,ref,action,user["name"],{"title":row["title"]})
            record_event(db,category,user["name"],action,f"#{ref} {row['title']}")
    return {"deleted":deleted}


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


def event_values(labels, old, new, changes):
    before = {label:old[key] for key,label in labels.items()}
    after = {label:new[key] for key,label in labels.items()}
    if changes:
        before.update(changes["기존 조건"])
        after.update(dict.fromkeys(changes["기존 조건"], ""))
        after.update(changes["기본 조건"])
    return before, after


def management_event(db, kind, identity, action, actor, detail):
    field = "task_id" if kind == "task" else "kpi_no"
    db.execute(
        f"INSERT INTO management_event({field},action,actor,detail) VALUES(?,?,?,?)",
        (identity, action, actor, dump(detail)),
    )


def check_revision(db, data, field, key):
    if "revision" not in data:
        return  # Internal callers without a previously opened editor.
    from backend.daily.workspace_drafts import DraftConflict
    latest = db.execute(f"SELECT COALESCE(MAX(id),0) FROM management_event WHERE {field}=?", (key,)).fetchone()[0]
    if data["revision"] != latest:
        raise DraftConflict("다른 사용자가 먼저 수정했습니다. 입력한 내용을 복사한 뒤 상세 화면을 다시 열어 주세요.")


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
            TASK_QUERY + "WHERE t.id=?",
            (identity,),
        ).fetchone()
        if not task:
            raise ValueError("업무를 찾을 수 없어요.")
        require_active(db,task["kpi_no"],identity)
        check_revision(db, data, "task_id", identity)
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
        purpose = clean(data.get("purpose",task["purpose"]))
        if len(purpose)>4000:
            raise ValueError("업무 목적은 4,000자까지 입력하세요.")
        if purpose != task["purpose"]:
            db.execute("INSERT INTO task_purpose VALUES(?,?) ON CONFLICT(task_id) DO UPDATE SET purpose=excluded.purpose",
                       (identity,purpose))
        detail = {"purpose":purpose, "status": status, "assignee": assignee, "next_plan": plan, "completion": completion, "reason": reason}
        dates = save_schedule(db, identity, data, task)
        detail.update(dates)
        changes = save_defaults(db,"task",identity,data)
        if changes:
            detail["defaults"] = changes["기본 조건"]
        if not dates and not changes and not reason and all(task[key] == detail[key] for key in ("status", "assignee", "next_plan", "completion", "purpose")):
            return {"id": identity}
        db.execute("UPDATE task SET status=?,assignee=?,next_plan=?,completion=? WHERE id=?",
                   (status, assignee, plan, completion, identity))
        management_event(db, "task", identity, action, actor, detail)
        labels = {"purpose":"업무 목적","status":"상태","assignee":"담당자","next_plan":"다음 계획","completion":"완료 요약"}
        if dates:
            labels.update(SCHEDULE_LABELS)
        record_event(db,"업무",actor,action,f"#{identity} {task['title']}",
                     *event_values(labels, task, detail, changes),reason)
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
        require_active(db,no)
        check_revision(db, data, "kpi_no", no)
        changes = None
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
            changes = save_defaults(db,"kpi",no,data)
            if changes:
                details["defaults"] = changes["기본 조건"]
            management_event(db, "kpi", no, "KPI 수정", actor, details)
        else:
            closed_on, summary = (clean(data.get(field)) for field in ("closed_on", "closure_summary"))
            if not summary or len(summary) > 4000 or not closed_on or day(closed_on) != closed_on:
                raise ValueError("종료일과 결과 요약을 입력하세요.")
            unfinished = [r[0] for r in db.execute(
                "SELECT title FROM task WHERE kpi_no=? AND status<>'완료' AND NOT EXISTS (SELECT 1 FROM work_profile WHERE kind='task' AND ref=CAST(task.id AS TEXT) AND deleted=1) ORDER BY id", (no,)
            )]
            if unfinished:
                raise ValueError("미완료 업무를 먼저 정리하세요: " + ", ".join(unfinished))
            db.execute("UPDATE kpi SET closed_on=?,closure_summary=? WHERE no=?", (closed_on, summary, no))
            management_event(db, "kpi", no, "KPI 종료", actor, {"closed_on": closed_on, "closure_summary": summary})
        labels = {"title":"제목","description":"설명","assignee":"담당자","priority":"우선순위",
                  "due_on":"목표일","closed_on":"종료일","closure_summary":"종료 요약"}
        current = db.execute("SELECT * FROM kpi WHERE no=?", (no,)).fetchone()
        record_event(db,"KPI",actor,{"edit":"KPI 수정","close":"KPI 종료","reopen":"KPI 재개"}[action],
                     f"#{no} {current['title']}",*event_values(labels, row, current, changes),data.get("reason"))
    return {"no": no}


def add_kpi_task(db, data, creator=None, actor=None, members=(), *, in_batch=False):
    if not isinstance(data, dict):
        raise ValueError("업무 정보를 확인하세요.")
    no, title = data.get("kpi_no"), data.get("title")
    if (no is not None and not isinstance(no, str)) or not isinstance(title, str) or not title.strip():
        raise ValueError("KPI와 업무명을 입력하세요.")
    title = title.strip()
    if len(title) > 200:
        raise ValueError("업무명은 200자까지 입력할 수 있어요.")
    with nullcontext() if in_batch else immediate_transaction(db):
        if no is None:
            area = clean(data.get("area"))
            if not area or area == "*" or len(area)>100:
                raise ValueError("일반 업무의 영역을 입력하세요.")
            if db.execute("SELECT 1 FROM task WHERE area=? AND kpi_no IS NULL AND title=?", (area,title)).fetchone():
                raise ValueError("이미 같은 이름의 일반 업무가 있어요.")
            inserted = db.execute("INSERT INTO task(area,title) VALUES(?,?)", (area,title))
        else:
            require_active(db,no)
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
                raise ValueError("이 KPI에 이미 같은 이름의 업무가 있어요. 휴지통도 확인하세요.")
        purpose = clean(data.get("purpose"))
        if len(purpose)>4000:
            raise ValueError("업무 목적은 4,000자까지 입력하세요.")
        if purpose:
            db.execute("INSERT INTO task_purpose VALUES(?,?)",(inserted.lastrowid,purpose))
        add_files(db, "task", inserted.lastrowid, data.get("files", []), actor)
        status = data.get("status", "미착수")
        owner, plan, reason = (clean(data.get(key)) for key in ("assignee","next_plan","reason"))
        if status not in ("미착수","진행 중","대기") or len(owner)>80 or len(plan)>4000 or len(reason)>1000:
            raise ValueError("초기 상태, 담당자와 다음 계획을 확인하세요.")
        if status == "대기" and not reason:
            raise ValueError("대기 사유를 입력하세요.")
        db.execute("UPDATE task SET status=?,assignee=?,next_plan=? WHERE id=?", (status,owner,plan,inserted.lastrowid))
        if owner or plan or status != "미착수":
            management_event(db, "task", inserted.lastrowid, "업무 등록", actor,
                             dict(status=status,assignee=owner,next_plan=plan,reason=reason))
        dates = save_schedule(db, inserted.lastrowid, data)
        save_defaults(db,"task",inserted.lastrowid,data)
        if creator is not None:
            db.execute("INSERT INTO task_member VALUES(?,?)", (creator, inserted.lastrowid))
        for member in members:
            db.execute("INSERT INTO task_member VALUES(?,?) ON CONFLICT DO NOTHING", (member["id"], inserted.lastrowid))
        joined = {"공동 참여자":", ".join(member["name"] for member in members)} if members else {}
        record_event(db,"업무",actor,"업무 등록",f"#{inserted.lastrowid} {title}",after={"KPI 번호":no, **joined, **{SCHEDULE_LABELS[k]:v for k,v in dates.items()}})
    return {"id": inserted.lastrowid, "kpi_no": no, "title": title}


def registration_number(raw, quarter=""):
    ids = numbers(raw)
    if len(ids) != 1 or len(ids[0]) > 40:
        raise ValueError("KPI 번호를 하나만 입력하세요. 최대 40자입니다.")
    if quarter and not re.fullmatch(r"[0-9]{4}Q[1-4]", quarter):
        raise ValueError("등록 분기를 2026Q4 형식으로 입력하세요.")
    return ids[0] + ("@" + quarter if quarter else "")


def add_kpi(db, data, actor=None, *, in_batch=False):
    if not isinstance(data, dict):
        raise ValueError("KPI 정보를 확인하세요.")
    raw_no, area, title = (data.get(field) for field in ("no", "area", "title"))
    if not all(isinstance(value, str) and value.strip() for value in (raw_no, area, title)):
        raise ValueError("KPI 번호, 업무 영역, 제목을 모두 입력하세요.")
    quarter = clean(data.get("quarter")).upper()
    no = registration_number(raw_no, quarter)
    status = data.get("initial_status","진행 중")
    link = clean(data.get("input_path"))
    if status not in ("미착수","진행 중") or len(link)>2000:
        raise ValueError("초기 상태와 기준 자료 경로를 확인하세요.")
    area, title = area.strip(), title.strip()
    if len(area) > 100 or len(title) > 200:
        raise ValueError("업무 영역은 100자, 제목은 200자까지 입력할 수 있어요.")
    description = clean(data.get("description"))
    if len(description) > 4000:
        raise ValueError("과제 배경은 4,000자까지 입력할 수 있어요.")
    plan = kpi_plan(data)
    with nullcontext() if in_batch else db:
        inserted = db.execute(
            "INSERT INTO kpi(no,area,title,description,source,assignee,due_on,priority) "
            "VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(no) DO NOTHING",
            (no, area, title, description, dump({"source":"KPI 관리","title":title,"quarter":quarter,"initial_status":status,"input_path":link,"registered":date.today().isoformat()}),
             plan["assignee"], plan["due_on"], plan["priority"]),
        )
        if inserted.rowcount != 1:
            raise ValueError("이미 등록된 KPI 번호예요. 휴지통도 확인하세요.")
        add_files(db, "kpi", no, data.get("files", []), actor)
        save_defaults(db,"kpi",no,data)
        record_event(db,"KPI",actor,"KPI 등록",f"#{no} {title}",after={"영역":area,"담당자":plan["assignee"]})
    return {"no": no, "area": area, "title": title}
