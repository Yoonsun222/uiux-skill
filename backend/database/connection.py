from contextlib import contextmanager
import hashlib, json, sqlite3
from backend.admin.activity_log import ensure_log


def dump(x):
    return json.dumps(x, ensure_ascii=False)


def digest(b):
    return hashlib.sha256(b).hexdigest()


@contextmanager
def immediate_transaction(db):
    """Reserve the writer before reading state used by a later update."""
    with db:
        db.execute("BEGIN IMMEDIATE")
        yield


PURPOSE_SCHEMA = """CREATE TABLE IF NOT EXISTS task_purpose(
    task_id INTEGER PRIMARY KEY REFERENCES task(id), purpose TEXT NOT NULL)"""

SCHEDULE_SCHEMA = """CREATE TABLE IF NOT EXISTS task_schedule(
    task_id INTEGER PRIMARY KEY REFERENCES task(id),
    start_on TEXT NOT NULL DEFAULT '', expected_end_on TEXT NOT NULL DEFAULT '',
    CHECK(start_on='' OR expected_end_on='' OR start_on<=expected_end_on))"""


PROFILE_SCHEMA = """CREATE TABLE IF NOT EXISTS work_profile(
    kind TEXT NOT NULL CHECK(kind IN ('kpi','task')), ref TEXT NOT NULL,
    defaults TEXT NOT NULL DEFAULT '{}', deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
    PRIMARY KEY(kind,ref))"""


def connect(path):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.executescript("""
    CREATE TABLE IF NOT EXISTS workspace_record(
        id INTEGER PRIMARY KEY, draft_id TEXT NOT NULL UNIQUE, work_date TEXT NOT NULL, payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspace_record_history(
        record_id INTEGER NOT NULL REFERENCES workspace_record(id),
        version INTEGER NOT NULL,
        previous_payload TEXT NOT NULL,
        reason TEXT NOT NULL,
        changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(record_id, version)
    );
    CREATE TABLE IF NOT EXISTS batch(id INTEGER PRIMARY KEY, digest TEXT UNIQUE, filename TEXT, daily BLOB, ledger BLOB, registry TEXT, mapping TEXT, warnings TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS fragment(id INTEGER PRIMARY KEY,batch_id INTEGER REFERENCES batch, sheet TEXT,cell TEXT,part INTEGER,payload TEXT,decision TEXT DEFAULT '대기', UNIQUE(batch_id,sheet,cell,part));
    CREATE TABLE IF NOT EXISTS kpi(no TEXT PRIMARY KEY,area TEXT,title TEXT,source TEXT);
    CREATE TABLE IF NOT EXISTS task(id INTEGER PRIMARY KEY,area TEXT, kpi_no TEXT REFERENCES kpi,title TEXT, UNIQUE(area,kpi_no,title));
    CREATE TABLE IF NOT EXISTS management_event(
        id INTEGER PRIMARY KEY, task_id INTEGER REFERENCES task(id), kpi_no TEXT REFERENCES kpi(no),
        action TEXT NOT NULL, actor TEXT NOT NULL, detail TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY,task_id INTEGER REFERENCES task);
    CREATE TABLE IF NOT EXISTS revision(id INTEGER PRIMARY KEY,activity_id INTEGER REFERENCES activity,version INTEGER,fragment_id INTEGER UNIQUE REFERENCES fragment,work_date TEXT,body TEXT,observation TEXT,result TEXT,next_action TEXT,author TEXT,conditions TEXT,reviewer TEXT,reason TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(activity_id,version));
    CREATE TABLE IF NOT EXISTS condition_term(revision_id INTEGER REFERENCES revision,dimension TEXT,value TEXT,PRIMARY KEY(revision_id,dimension,value));
    CREATE INDEX IF NOT EXISTS cond_search ON condition_term(dimension,value);
    CREATE TABLE IF NOT EXISTS revision_kpi(
      revision_id INTEGER NOT NULL REFERENCES revision,
      kpi_no TEXT NOT NULL REFERENCES kpi, PRIMARY KEY(revision_id,kpi_no));
    CREATE INDEX IF NOT EXISTS by_kpi ON revision_kpi(kpi_no,revision_id);
    CREATE TABLE IF NOT EXISTS revision_owner(
      revision_id INTEGER NOT NULL REFERENCES revision, name TEXT NOT NULL,
      PRIMARY KEY(revision_id,name));
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,fragment_id INTEGER REFERENCES fragment,action TEXT,reviewer TEXT,reason TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS queue ON fragment(batch_id,decision);
    CREATE INDEX IF NOT EXISTS by_date ON revision(work_date);
    CREATE VIEW IF NOT EXISTS daily AS SELECT r.activity_id,r.version,r.work_date,t.area,t.kpi_no,t.title AS task,r.body,r.observation,r.result,r.next_action,r.author,r.conditions,f.sheet,f.cell,f.part,f.batch_id,r.reviewer,r.reason
    FROM revision r JOIN activity a ON a.id=r.activity_id JOIN task t ON t.id=a.task_id JOIN fragment f ON f.id=r.fragment_id
    WHERE r.version=(SELECT MAX(z.version) FROM revision z WHERE z.activity_id=r.activity_id);
    CREATE VIEW IF NOT EXISTS daily_linked AS
    SELECT d.*, (SELECT group_concat(kpi_no, ', ') FROM revision_kpi
                   WHERE revision_id=r.id) AS related_kpis
    FROM daily d JOIN revision r ON r.activity_id=d.activity_id AND r.version=d.version;
    CREATE VIEW IF NOT EXISTS daily_people AS
    SELECT d.*, (SELECT group_concat(name, ', ') FROM revision_owner WHERE revision_id=r.id) AS owners
    FROM daily_linked d JOIN revision r ON r.activity_id=d.activity_id AND r.version=d.version;
    """)
    migrations = {
        "workspace_record_history": {"editor": "TEXT"},
        "workspace_record": {"task_id": "INTEGER REFERENCES task(id)"},
        "task": {"status": "TEXT NOT NULL DEFAULT '미착수'", "assignee": "TEXT NOT NULL DEFAULT ''",
                 "next_plan": "TEXT NOT NULL DEFAULT ''", "completion": "TEXT NOT NULL DEFAULT ''"},
        "kpi": {"description": "TEXT NOT NULL DEFAULT ''", "closed_on": "TEXT",
                "assignee": "TEXT NOT NULL DEFAULT ''", "due_on": "TEXT NOT NULL DEFAULT ''",
                "priority": "TEXT NOT NULL DEFAULT '보통'",
                "closure_summary": "TEXT NOT NULL DEFAULT ''"},
    }
    with immediate_transaction(db):
        for table, additions in migrations.items():
            columns = {column["name"] for column in db.execute(f"PRAGMA table_info({table})")}
            for column, definition in additions.items():
                if column not in columns:
                    db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
        db.execute(PROFILE_SCHEMA)
        db.execute(SCHEDULE_SCHEMA)
        db.execute(PURPOSE_SCHEMA)
        ensure_log(db)
    db.execute("CREATE INDEX IF NOT EXISTS workspace_task ON workspace_record(task_id)")
    db.commit()
    return db
