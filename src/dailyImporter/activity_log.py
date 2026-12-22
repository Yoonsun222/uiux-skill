"""Admin timeline. The caller owns the transaction and chooses public fields."""
import json
from datetime import date


def ensure_log(db):
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='activity_log'").fetchone():
        return
    db.execute("""CREATE TABLE activity_log(
        id INTEGER PRIMARY KEY, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        kind TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL,
        target TEXT NOT NULL, changes TEXT NOT NULL, reason TEXT NOT NULL)""")
    # Preserve the recorded time and actor. Never infer missing before-values.
    db.execute("""INSERT INTO activity_log(created,kind,actor,action,target,changes,reason)
        SELECT created_at,CASE WHEN task_id IS NULL THEN 'KPI' ELSE '업무' END,
        actor,action,COALESCE('업무 #'||task_id,'KPI #'||kpi_no,'기존 항목'),'{}','기존 관리 이력'
        FROM management_event
        UNION ALL SELECT changed_at,'Daily',COALESCE(editor,'미기록'),'Daily 정정',
        'Daily #'||record_id||' · v'||version,'{}',reason FROM workspace_record_history
        UNION ALL SELECT a.created,'Excel',COALESCE(a.reviewer,'미기록'),a.action,
        COALESCE(f.sheet||'!'||f.cell,'기존 후보'),'{}',COALESCE(a.reason,'')
        FROM audit a LEFT JOIN fragment f ON f.id=a.fragment_id""")


def record_event(db, kind, actor, action, target, before=None, after=None, reason=""):
    before, after = before or {}, after or {}
    changes = {key: [before.get(key), value] for key,value in after.items()
               if before.get(key) != value}
    db.execute("""INSERT INTO activity_log(kind,actor,action,target,changes,reason)
                  VALUES(?,?,?,?,?,?)""", (kind, actor or "미기록", action, target,
                  json.dumps(changes, ensure_ascii=False), reason or ""))


def activity_page(db, user, filters):
    if not user or user["role"] != "관리자" or user.get("temporary"):
        raise PermissionError()
    clauses, values = [], []
    for field in ("kind","actor"):
        if filters.get(field):
            clauses.append(field+"=?")
            values.append(filters[field])
    for field, op in (("start",">="),("end","<=")):
        if filters.get(field):
            clauses.append("date(created,'localtime')"+op+"?")
            values.append(date.fromisoformat(filters[field]).isoformat())
    if filters.get("start") and filters.get("end") and filters["start"] > filters["end"]:
        raise ValueError("시작일과 종료일을 확인하세요.")
    term = filters.get("q","").strip()
    if term:
        clauses.append("instr(lower(action||' '||target||' '||actor||' '||reason),lower(?))>0")
        values.append(term)
    where = " AND ".join(clauses) or "1"
    total = db.execute("SELECT count(*) FROM activity_log WHERE "+where, values).fetchone()[0]
    pages = max(1,(total+29)//30)
    page = max(1,min(pages,int(filters.get("page",1))))
    rows = db.execute(f"""SELECT id,datetime(created,'localtime') AS stamp,kind,actor,action,
                          target,changes,reason FROM activity_log WHERE {where}
                          ORDER BY created DESC,id DESC LIMIT 30 OFFSET ?""", [*values,(page-1)*30])
    return dict(rows=[dict(row, changes=json.loads(row["changes"])) for row in rows],
                total=total,page=page,pages=pages)
