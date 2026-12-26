"""Shared knowledge from confirmed activities, monthly events and team workload."""
from datetime import date
from calendar import monthrange

from backend.admin.activity_log import record_event
from backend.daily.daily_records import workspace_history
from backend.daily.workspace_drafts import DraftConflict
from backend.database.connection import immediate_transaction
from backend.work.management import list_workspace_tasks
from backend.work.profiles import require_active, profiles


def source(db, user, key):
    if type(key) is not int or not key:
        raise ValueError("확정 기록을 선택하세요.")
    rows = workspace_history(db, ids=[key], area=user["area"])
    if not rows or not rows[0].get("task_id"):
        raise PermissionError()
    row = rows[0]
    require_active(db, row["kpi_no"], row["task_id"])
    return row


def write_case(db, accounts, user, data):
    key = data["source"]
    values = []
    for field, limit in (("title",160), ("cause",3000), ("solution",3000), ("tags",240)):
        value = data.get(field, "")
        if not isinstance(value,str) or len(value)>limit or (field!="tags" and not value.strip()):
            raise ValueError("제목, 원인, 해결 방법과 입력 길이를 확인하세요.")
        values.append(value.strip())
    with immediate_transaction(db):
        row = source(db,user,key)
        if user["role"]!="관리자" and (user["role"]!="작성자" or row["task_id"] not in accounts.members(user)):
            raise PermissionError()
        old = db.execute("SELECT * FROM knowledge_case WHERE source=?", (key,)).fetchone()
        if old and old["author"]!=user["id"] and user["role"]!="관리자":
            raise PermissionError()
        if data.get("version") != (old["version"] if old else 0) or data.get("source_version")!=row["version"]:
            raise DraftConflict("다른 사람이 원문이나 사례를 변경했습니다. 내용을 복사하고 최신 기록을 확인하세요.")
        db.execute("""INSERT INTO knowledge_case(source,task_id,author,title,cause,solution,tags,source_version)
            VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(source) DO UPDATE SET title=excluded.title,
            cause=excluded.cause,solution=excluded.solution,tags=excluded.tags,
            source_version=excluded.source_version,version=version+1,updated=CURRENT_TIMESTAMP""",
            (key,row["task_id"],user["id"],*values,row["version"]))
        record_event(db,"Daily",user["name"],"지식 수정" if old else "지식 등록",values[0])
    return dict(source=key)


def library(db, accounts, user, area):
    cases = {r["source"]:dict(r) for r in db.execute("""SELECT c.*,a.name FROM knowledge_case c
        JOIN account a ON c.author=a.id JOIN task t ON c.task_id=t.id
        WHERE (?='*' OR t.area=?) AND NOT EXISTS (SELECT 1 FROM work_profile p WHERE p.deleted=1
          AND ((p.kind='task' AND p.ref=CAST(t.id AS TEXT)) OR (p.kind='kpi' AND p.ref=t.kpi_no)))
        ORDER BY c.updated DESC, c.rowid DESC""",(area,area))}
    keys = list(cases)
    members = accounts.members(user)
    for i in range(0,len(keys),200):
        for row in workspace_history(db, ids=keys[i:i+200],area=area):
            entry = cases[row["activity_id"]]
            if entry["task_id"]!=row["task_id"]:
                continue
            entry.update(task=row["task"],area=row["area"],kpi_no=row["kpi_no"],day=row["work_date"],
                         conditions=row.get("condition_sets") or [row.get("conditions") or {}],
                         current_version=row["version"],editable=user["role"]=="관리자" or
                         (user["role"]=="작성자" and entry["author"]==user["id"] and row["task_id"] in members))
    return [entry for entry in cases.values() if "current_version" in entry]


def monthly(db, area, month):
    start = date.fromisoformat(month+"-01")
    end = start.replace(day=monthrange(start.year,start.month)[1])
    params = (start.isoformat(),end.isoformat(),area,area)
    return [dict(row) for row in db.execute("""
        SELECT -r.id AS source, r.work_date AS day, t.id AS task_id,
               json_extract(r.payload,'$.author') AS author, t.title
          FROM workspace_record r JOIN task t ON t.id=r.task_id
         WHERE r.work_date BETWEEN ? AND ? AND (?='*' OR t.area=?)
        UNION ALL
        SELECT d.activity_id,d.work_date,a.task_id,d.author,d.task
          FROM daily d JOIN activity a ON a.id=d.activity_id
         WHERE d.work_date BETWEEN ? AND ? AND (?='*' OR d.area=?)
        ORDER BY day,source""",params+params)]


def overview(db, user, data, action):
    area = data.get("area") or user["area"]
    if user["area"] not in ("*",area):
        raise PermissionError()
    if action=="leader-summary" and user["role"]!="관리자" and not user.get("dashboard"):
        raise PermissionError()
    index = profiles(db)
    kpis = [dict(r) for r in db.execute("""SELECT no,title,area,assignee,due_on,closed_on FROM kpi
        WHERE ?='*' OR area=? ORDER BY no""",(area,area)) if not index.get(("kpi",r["no"]),({},False))[1]]
    fields = ("id","title","area","kpi_no","assignee","status","closed_on","start_on","expected_end_on")
    tasks = [{k:r[k] for k in fields} for r in list_workspace_tasks(db) if area in ("*",r["area"])]
    if action=="leader-summary":
        people = [r[0] for r in db.execute("""SELECT name FROM account
            WHERE active=1 AND role!='조회자' AND (?='*' OR area=?) ORDER BY name""",(area,area))]
        return dict(tasks=tasks,kpis=kpis,people=people)
    active = {t["id"] for t in tasks}
    records = [r for r in monthly(db,area,data["month"]) if r["task_id"] in active]
    return dict(tasks=tasks,kpis=kpis,records=records)


def handle(action, db, accounts, user, data):
    if action=="knowledge-save":
        return write_case(db,accounts,user,data)
    if action=="knowledge-source":
        row = source(db,user,data["source"])
        return accounts.scope(user,[row],"workspace-history")[0]
    if action=="knowledge-list":
        area = data.get("area") or user["area"]
        if user["area"] not in ("*",area):
            raise PermissionError()
        return library(db,accounts,user,area)
    return overview(db,user,data,action)
