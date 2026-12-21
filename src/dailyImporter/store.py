import sqlite3, hashlib, json, re
from datetime import date

from people import combine, names
from extract import numbers, weekday_mismatch, extract_book, key, day, compare, clean


def dump(x):
    return json.dumps(x, ensure_ascii=False)


def digest(b):
    return hashlib.sha256(b).hexdigest()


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
        "workspace_record": {"task_id": "INTEGER REFERENCES task(id)"},
        "task": {"status": "TEXT NOT NULL DEFAULT '미착수'", "assignee": "TEXT NOT NULL DEFAULT ''",
                 "next_plan": "TEXT NOT NULL DEFAULT ''", "completion": "TEXT NOT NULL DEFAULT ''"},
        "kpi": {"description": "TEXT NOT NULL DEFAULT ''", "closed_on": "TEXT",
                "closure_summary": "TEXT NOT NULL DEFAULT ''"},
    }
    with db:
        db.execute("BEGIN IMMEDIATE")
        for table, additions in migrations.items():
            columns = {column["name"] for column in db.execute(f"PRAGMA table_info({table})")}
            for column, definition in additions.items():
                if column not in columns:
                    db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
    db.execute("CREATE INDEX IF NOT EXISTS workspace_task ON workspace_record(task_id)")
    db.commit()
    return db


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
        for row in db.execute("SELECT no,area,title,description,closed_on,closure_summary FROM kpi ORDER BY no")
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
    with db:
        db.execute("BEGIN IMMEDIATE")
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
    return {"id": identity}


def save_kpi_management(db, data):
    no, action, actor = (clean(data.get(field)) for field in ("no", "action", "actor"))
    if not no or not actor or action not in ("edit", "close", "reopen"):
        raise ValueError("KPI, 변경 유형, 작성자를 확인하세요.")
    with db:
        db.execute("BEGIN IMMEDIATE")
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
            db.execute("UPDATE kpi SET title=?,description=? WHERE no=?", (title, description, no))
            management_event(db, "kpi", no, "KPI 수정", actor, {"title": title, "description": description})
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
    return {"no": no}


def add_kpi_task(db, data):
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
    return {"id": inserted.lastrowid, "kpi_no": no, "title": title}


def add_kpi(db, data):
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
    with db:
        inserted = db.execute(
            "INSERT INTO kpi(no,area,title,source) VALUES(?,?,?,?) ON CONFLICT(no) DO NOTHING",
            (no, area, title, dump({"source": "KPI 관리", "title": title})),
        )
        if inserted.rowcount != 1:
            raise ValueError("이미 등록된 KPI 번호예요.")
    return {"no": no, "area": area, "title": title}


def save_workspace_records(db, rows):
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
    with db:
        db.execute("BEGIN IMMEDIATE")
        for draft_id, work_date, record, task_id, change_plan in prepared:
            if db.execute("SELECT 1 FROM workspace_record WHERE draft_id=?", (draft_id,)).fetchone():
                continue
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
    return {"saved": len(prepared)}


def workspace_record_versions(db, record_id):
    return [
        dict(version=row["version"], reason=row["reason"], changed_at=row["changed_at"],
             previous=json.loads(row["previous_payload"]))
        for row in db.execute(
            "SELECT version, previous_payload, reason, changed_at FROM workspace_record_history "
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
            "INSERT INTO workspace_record_history(record_id,version,previous_payload,reason) VALUES(?,?,?,?)",
            (record_id, version + 1, row["payload"], reason.strip()),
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


def upload(db, name, blob, master=b"", cfg=None):
    cfg = cfg or {}
    if master == blob:
        master = b""
    reg, rows, w = extract_book(blob, master, cfg)
    sign = digest(
        ("v0.5:" + digest(blob) + digest(master) + json.dumps(cfg, sort_keys=True)).encode()
    )
    existing = db.execute("SELECT id FROM batch WHERE digest=?", (sign,)).fetchone()
    if existing:
        return existing[0]
    if db.execute("SELECT 1 FROM batch LIMIT 1").fetchone():
        w.append(
            "새 배치입니다. 기존 DB와 동일하거나 수정된 파일이면 이전 기록과 대조하세요."
        )
    with db:
        b = db.execute(
            "INSERT INTO batch(digest,filename,daily,ledger,registry,mapping,warnings) VALUES(?,?,?,?,?,?,?)",
            (sign, name, blob, master, dump(reg), dump(cfg), dump(w)),
        ).lastrowid
        db.executemany(
            "INSERT INTO fragment(batch_id,sheet,cell,part,payload) VALUES(?,?,?,?,?)",
            [(b, x["sheet"], x["cell"], x["part"], dump(x)) for x in rows],
        )
    return b


def title_based_candidate(x):
    """Apply the same review policy to legacy, unapproved fragments on read."""
    if x.get("title_matching"):
        return x
    parsed = parse(x["fragment"])
    ignored = ("본문과 번호 칸 불일치", "복수 KPI", "ETC 여부 확인",
               "원장 미확인", "시트 불일치")
    flags = [flag for flag in x["flags"] if not any(text in flag for text in ignored)]
    x.pop("in_period", None)
    return dict(x, title=parsed["title"], title_basis=parsed["title_basis"],
                classification=parsed["classification"], explicit_no=parsed["explicit_no"],
                no="", kpi_candidates=[], title_matching=True, flags=flags)


def group(x):
    if not x.get("candidate_title", x["title"]):
        return None
    return key(x["sheet"]), x.get("classification", ""), key(x.get("candidate_title", x["title"]))


def preview(db, b):
    info = db.execute(
        "SELECT filename,registry,warnings FROM batch WHERE id=?", (b,)
    ).fetchone()
    if not info:
        raise ValueError("배치를 확인하세요")
    rows = [
        dict(json.loads(r["payload"]), id=r["id"], decision=r["decision"])
        for r in db.execute(
            "SELECT id,payload,decision FROM fragment WHERE batch_id=? AND decision<>? ORDER BY id",
            (b, "재분할"),
        )
    ]
    approved = {
        r["fragment_id"]: r
        for r in db.execute(
            """
      SELECT r.fragment_id,t.kpi_no,t.title,r.work_date,r.conditions
      FROM revision r JOIN activity a ON r.activity_id=a.id
      JOIN task t ON t.id=a.task_id JOIN fragment f ON f.id=r.fragment_id
      WHERE f.batch_id=?""",
            (b,),
        )
    }
    for index, row in enumerate(rows):
        x = title_based_candidate(row)
        x["candidate_title"] = x["title"]
        rows[index] = x
        if x["id"] in approved:
            r = approved[x["id"]]
            x.update(
                no=r["kpi_no"] or "",
                title=r["title"],
                date=r["work_date"],
                conditions=json.loads(r["conditions"]),
            )
    rows.sort(key=lambda x: (x["date"] or "9999", x["id"]))
    holds = {
        r[0]: r[1]
        for r in db.execute(
            "SELECT fragment_id,reason FROM audit WHERE action='보류' ORDER BY id"
        )
    }
    groups = {}
    for x in rows:
        candidate = group(x)
        if candidate:
            groups.setdefault(candidate, []).append(x)
    for candidates in groups.values():
        for x in candidates:
            x["same_title_count"] = len(candidates)
    last = {}
    confirmed = {}
    for x in rows:
        if x["decision"] == "보류":
            x["flags"].append("보류 사유 " + holds.get(x["id"], ""))
        g = group(x) if x["date"] else None
        p = confirmed.get(g) or last.get(g)
        x.update(compare(x, p))
        x["previous"] = p["cell"] + " · " + p["decision"] if p else ""
        if p and not x["body"]:
            x["flags"].append("반복/변경 여부 확인")
        if p and p["decision"] == "대기":
            x["flags"].append("이전 후보 미승인. 누락 여부 확인")
        if g and x["decision"] not in ("제외", "보류"):
            last[g] = x
            if x["id"] in approved:
                confirmed[g] = x
    return dict(
        batch=b,
        filename=info[0],
        registry=json.loads(info[1]),
        warnings=json.loads(info[2]),
        rows=rows,
    )


def decide(db, v):
    with db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM fragment WHERE id=?", (v["id"],)).fetchone()
        if not row:
            raise ValueError("원문 없음")
        if row["decision"] not in ("대기", "보류"):
            return row["decision"]
        x = title_based_candidate(json.loads(row["payload"]))
        action = v["action"]
        user = clean(v.get("reviewer"))
        reason = clean(v.get("reason"))
        if not user or action not in ("신규", "정정", "제외", "보류"):
            raise ValueError("검토자와 처리 유형 확인")
        if action != "신규" and not reason:
            raise ValueError("사유를 입력하세요.")
        if action in ("신규", "정정"):
            manual_reason=reason
            wd = day(v["date"])
            if wd and not x['date'] and wd in x.get('date_candidates',[]) and v.get('picked')==wd and not x.get('year_conflict'):
                reason=(reason+' · ' if reason else '')+'검토자 선택 '+wd+' / '+x['year_basis']
            no = clean(v.get("no"))
            related=numbers(v.get("related",""))
            if weekday_mismatch(x["source_date"],wd) and not reason:
                raise ValueError("원문 요일과 다릅니다. 날짜 확인 근거를 입력하세요.")
            if no in related: raise ValueError("주 KPI를 관련 번호에 중복 입력하지 마세요.")
            title = clean(v["title"])
            body = clean(v["body"])
            if not (wd and title and body):
                raise ValueError("수행일(연도 포함), 업무명, 수행 내용을 확인하세요.")
            if not isinstance(v["conditions"], dict):
                raise ValueError("분석 조건은 JSON 객체로 입력하세요.")
            area = x["sheet"]
            if v.get("etc"):
                if no or related or not manual_reason:
                    raise ValueError(
                        "일반 업무는 KPI 번호를 비우고 분류 사유를 적어주세요."
                    )
            else:
                reg = json.loads(
                    db.execute(
                        "SELECT registry FROM batch WHERE id=?", (row["batch_id"],)
                    ).fetchone()[0]
                )
                for num in [no]+related:
                    if not num or num not in reg:
                        raise ValueError("원장에 일치하는 KPI 번호가 필요합니다.")
                    rec = reg[num]
                    if key(area) != key(rec["sheet"]):
                        raise ValueError(
                            "원장과 시트가 다릅니다. 번호나 원본을 확인하세요."
                        )
                    old = db.execute(
                        "SELECT area,title,closed_on,source FROM kpi WHERE no=?", (num,)
                    ).fetchone()
                    if old and old["closed_on"]:
                        raise ValueError("종료한 KPI를 재개한 뒤 활동을 반영하세요.")
                    original_title = json.loads(old["source"] or "{}").get("title") if old else None
                    if old and (key(old["area"]) != key(area) or rec["title"] not in (old["title"], original_title)):
                        raise ValueError("기존 DB의 KPI 정보와 충돌합니다.")
                    db.execute(
                        "INSERT OR IGNORE INTO kpi(no,area,title,source) VALUES(?,?,?,?)",
                        (num, area, rec["title"], dump(rec)),
                    )
            if (wd != x["date"] or no) and not reason:
                raise ValueError("날짜 변경 또는 수동 KPI 연결 근거를 입력하세요.")
            task = db.execute(
                "SELECT id,status FROM task WHERE area=? AND kpi_no IS ? AND title=?",
                (area, no or None, title),
            ).fetchone()
            if task and task["status"] == "완료":
                raise ValueError("완료한 업무를 재개한 뒤 활동을 반영하세요.")
            tid = (
                task[0]
                if task
                else db.execute(
                    "INSERT INTO task(area,kpi_no,title) VALUES(?,?,?)",
                    (area, no or None, title),
                ).lastrowid
            )
            if action == "신규":
                db.execute("UPDATE task SET status='진행 중' WHERE id=? AND status='미착수'", (tid,))
            if action == "정정":
                aid = int(v["target"])
                current = db.execute(
                    "SELECT max(version) FROM revision JOIN activity ON activity.id=revision.activity_id WHERE activity_id=? AND task_id=?",
                    (aid, tid),
                ).fetchone()[0]
                if current is None or int(v["base"]) != current:
                    raise ValueError("같은 Task의 현재 활동 ID와 버전을 확인하세요.")
                ver = current + 1
            else:
                if db.execute(
                    "SELECT 1 FROM daily WHERE area=? AND kpi_no IS ? AND task=? AND work_date=? AND body=?",
                    (area, no or None, title, wd, body),
                ).fetchone() and not v.get("distinct"):
                    raise ValueError(
                        "같은 날 동일 내용이 있습니다. 별도 수행이라면 중복 확인에 체크하세요."
                    )
                aid = db.execute(
                    "INSERT INTO activity(task_id) VALUES(?)", (tid,)
                ).lastrowid
                ver = 1
            db.execute(
                "INSERT INTO revision(activity_id,version,fragment_id,work_date,body,observation,result,next_action,author,conditions,reviewer,reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    aid,
                    ver,
                    row["id"],
                    wd,
                    body,
                    v.get("observation", ""),
                    v.get("result", ""),
                    v.get("next", ""),
                    v.get("author", ""),
                    dump(v["conditions"]),
                    user,
                    reason,
                ),
            )
            rev = db.execute(
                "SELECT id FROM revision WHERE fragment_id=?", (row["id"],)
            ).fetchone()[0]
            db.executemany("INSERT INTO revision_kpi VALUES(?,?)",[(rev,n) for n in related])
            db.executemany("INSERT INTO revision_owner VALUES(?,?)",
                           [(rev,person) for person in names(v.get("owner",""))])
            for dimension, val in v["conditions"].items():
                if not isinstance(val, str):
                    raise ValueError("조건은 문자열이어야 합니다.")
                values = (
                    re.split(r"[,，;]", val)
                    if dimension in ("Step", "Sensor", "Recipe", "호기", "PM")
                    else [val]
                )
                db.executemany(
                    "INSERT OR IGNORE INTO condition_term VALUES(?,?,?)",
                    [(rev, dimension, t.strip()) for t in values if t.strip()],
                )
        db.execute(
            "INSERT INTO audit(fragment_id,action,reviewer,reason) VALUES(?,?,?,?)",
            (row["id"], action, user, reason),
        )
        db.execute("UPDATE fragment SET decision=? WHERE id=?", (action, row["id"]))
        return action


def resplit(db, v):
    """Re-partition a pending cell without changing its original text."""
    from extract import parse

    with db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM fragment WHERE id=?", (v["id"],)).fetchone()
        if not row:
            raise ValueError("이미 분할된 셀입니다.")
        target = tuple(row[k] for k in ("batch_id", "sheet", "cell"))
        related = db.execute(
            "SELECT * FROM fragment WHERE batch_id=? AND sheet=? AND cell=?", target
        ).fetchall()
        if row["decision"] == "재분할" or any(
            z["decision"] not in ("대기", "보류", "재분할") for z in related
        ):
            raise ValueError("이미 처리한 조각이 있는 셀입니다.")
        user = clean(v["reviewer"])
        if not user:
            raise ValueError("검토자를 입력하세요.")
        x = json.loads(row["payload"])
        lines = x["raw"].splitlines()
        starts = sorted(
            set([0] + [int(s.strip()) - 1 for s in v["starts"].split(",") if s.strip()])
        )
        if min(starts) < 0 or max(starts) >= len(lines):
            raise ValueError("원문 줄 번호를 확인하세요.")
        for z in related:
            db.execute("UPDATE fragment SET decision='재분할' WHERE id=?", (z["id"],))
        for i, j in enumerate(starts):
            piece = "\n".join(
                lines[j : starts[i + 1] if i + 1 < len(starts) else None]
            ).strip()
            if not piece:
                raise ValueError("빈 조각이 있습니다.")
            p = parse(piece)
            person_flags=combine(p,x.get("source_author",""),x.get("source_owner",""))
            new = dict(
                x,
                **p,
                part=len(related) + i + 1,
                fragment=piece,
                flags=["수동 분리. 날짜와 번호 확인"]+person_flags
            )
            db.execute(
                "INSERT INTO fragment(batch_id,sheet,cell,part,payload) VALUES(?,?,?,?,?)",
                (*target, new["part"], dump(new)),
            )
        db.execute(
            "INSERT INTO audit(fragment_id,action,reviewer,reason) VALUES(?,?,?,?)",
            (row["id"], "재분할", user, str(starts)),
        )
