"""Local inbox, participant comments and observed monthly completion rates."""
from datetime import datetime, timedelta
from backend.database.connection import immediate_transaction
from backend.work.profiles import require_active

SCHEMAS = (
    """CREATE TABLE IF NOT EXISTS dashboard_access(
        account_id INTEGER PRIMARY KEY REFERENCES account ON DELETE CASCADE)""",
    """CREATE TABLE IF NOT EXISTS knowledge_case(
        source INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES task,
        author INTEGER NOT NULL REFERENCES account, title TEXT NOT NULL, cause TEXT NOT NULL,
        solution TEXT NOT NULL, tags TEXT NOT NULL, source_version INTEGER NOT NULL,
        version INTEGER NOT NULL DEFAULT 1, updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""",
    """CREATE TABLE IF NOT EXISTS task_comment(
        id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES task,
        author INTEGER NOT NULL REFERENCES account, body TEXT NOT NULL,
        mention INTEGER REFERENCES account, seen INTEGER DEFAULT 0, created TEXT NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS monthly_progress(
        no TEXT NOT NULL REFERENCES kpi(no), month TEXT NOT NULL,
        done INTEGER NOT NULL, total INTEGER NOT NULL, PRIMARY KEY(no,month))""",
    """CREATE TABLE IF NOT EXISTS weekly_delivery(
        recipient INTEGER NOT NULL REFERENCES account, area TEXT NOT NULL, start TEXT NOT NULL,
        seen INTEGER DEFAULT 0, PRIMARY KEY(recipient,area,start))""",
    """CREATE TABLE IF NOT EXISTS weekly_setting(
        recipient INTEGER PRIMARY KEY REFERENCES account, area TEXT NOT NULL, hour INTEGER NOT NULL)"""
)


def install(db):
    for schema in SCHEMAS:
        db.execute(schema)


def snapshot(db, now):
    db.execute("""INSERT INTO monthly_progress
        SELECT k.no, ?, COUNT(CASE WHEN t.status='완료' THEN 1 END), COUNT(t.id)
        FROM kpi k LEFT JOIN task t ON t.kpi_no=k.no AND NOT EXISTS
          (SELECT 1 FROM work_profile WHERE kind='task' AND ref=CAST(t.id AS TEXT) AND deleted=1)
        WHERE NOT EXISTS (SELECT 1 FROM work_profile WHERE kind='kpi' AND ref=k.no AND deleted=1)
        GROUP BY k.no ON CONFLICT(no,month) DO UPDATE SET done=excluded.done,total=excluded.total
        WHERE done<>excluded.done OR total<>excluded.total""", (now.strftime("%Y-%m"),))


def deliver(db, now):
    monday = now.date() - timedelta(days=now.weekday())
    start = (monday - timedelta(days=7)).isoformat()
    db.execute("""INSERT OR IGNORE INTO weekly_delivery(recipient,area,start)
        SELECT s.recipient,s.area,? FROM weekly_setting s JOIN account a ON a.id=s.recipient
        WHERE a.active=1 AND a.area=s.area AND s.hour<=?""",
        (start, now.hour if now.weekday() == 0 else 23))


def discussion(db, accounts, user, data):
    task = int(data["id"])
    accounts.visible(user, "task", task)
    no, area = db.execute("SELECT kpi_no,area FROM task WHERE id=?", (task,)).fetchone()
    require_active(db, no, task)
    allowed = user["role"] != "조회자" and task in accounts.members(user)
    people = [dict(r) for r in db.execute("""SELECT a.id,a.name FROM task_member m
        JOIN account a ON a.id=m.account_id WHERE m.task_id=? AND a.active=1
        AND a.area IN ('*',?) AND a.id<>? ORDER BY a.name""", (task, area, user["id"]))] if allowed else []
    if "body" in data:
        if not allowed:
            raise PermissionError()
        text = data["body"]
        if not isinstance(text, str) or not 1 <= len(text.strip()) <= 2000:
            raise ValueError("댓글은 1~2000자로 입력하세요.")
        mention = data.get("mention")
        if mention is not None and mention not in {p["id"] for p in people}:
            raise ValueError("현재 업무 참여자를 선택하세요.")
        db.execute("INSERT INTO task_comment(task_id,author,body,mention,created) VALUES(?,?,?,?,?)",
                   (task,user["id"],text.strip(),mention,datetime.now().strftime("%Y-%m-%d %H:%M")))
    rows = db.execute("""SELECT a.name,c.body,c.created,b.name AS mention FROM task_comment c
        JOIN account a ON a.id=c.author LEFT JOIN account b ON b.id=c.mention
        WHERE task_id=? ORDER BY c.id DESC""", (task,))
    return dict(rows=[dict(r) for r in rows], allowed=allowed, people=people)


def inbox(db, user, data, now):
    uid, area = user["id"], user["area"]
    if "hour" in data:
        hour = data["hour"]
        if hour is None:
            db.execute("DELETE FROM weekly_setting WHERE recipient=?", (uid,))
        elif type(hour) is int and 0 <= hour <= 23:
            db.execute("INSERT OR REPLACE INTO weekly_setting VALUES(?,?,?)", (uid,area,hour))
        else:
            raise ValueError("예약 시각을 확인하세요.")
    deliver(db, now)
    if data.get("read"):
        db.execute("UPDATE task_comment SET seen=1 WHERE mention=? AND id=?", (uid,data["read"]))
    if data.get("start"):
        db.execute("UPDATE weekly_delivery SET seen=1 WHERE recipient=? AND area=? AND start=?",
                   (uid,area,data["start"]))
    setting = db.execute("SELECT hour FROM weekly_setting WHERE recipient=? AND area=?", (uid,area)).fetchone()
    reports = db.execute("""SELECT start,seen FROM weekly_delivery WHERE recipient=? AND area=?
        ORDER BY start DESC LIMIT 12""", (uid,area))
    mentions = db.execute("""SELECT c.id,c.task_id,t.title,a.name,c.created,t.area FROM task_comment c
        JOIN task t ON t.id=c.task_id JOIN account a ON a.id=c.author
        WHERE c.mention=? AND c.seen=0 AND (?='*' OR t.area=?)
        AND NOT EXISTS (SELECT 1 FROM work_profile WHERE deleted=1 AND
          ((kind='task' AND ref=CAST(t.id AS TEXT)) OR (kind='kpi' AND ref=t.kpi_no)))
        ORDER BY c.id DESC""", (uid,area,area))
    return dict(hour=setting[0] if setting else None, reports=[dict(r) for r in reports],
                mentions=[dict(r) for r in mentions])


def handle(action, db, accounts, user, data):
    with immediate_transaction(db):
        now = datetime.now()
        if action == "discussion":
            return discussion(db,accounts,user,data)
        if action == "inbox":
            return inbox(db,user,data,now)
        no = data["no"]
        accounts.visible(user,"kpi",no)
        require_active(db,no)
        snapshot(db,now)
        return [dict(r) for r in db.execute("""SELECT month,done,total FROM monthly_progress
            WHERE no=? ORDER BY month DESC LIMIT 12""", (no,))]
