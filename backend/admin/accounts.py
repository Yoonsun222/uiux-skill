"""Local accounts, scoped views and server-side authorization for DeepFlow."""
import hashlib
import json
from datetime import datetime, timezone
from backend.daily.daily_records import workspace_history
from backend.daily.workspace_drafts import valid_draft_id, DraftConflict
import hmac
import re
import secrets
import time
from http.cookies import SimpleCookie
from backend.database.connection import immediate_transaction
from backend.work.management import change_visibility
from backend.daily.workspace_drafts import DRAFT_SCHEMA, list_drafts, save_draft
from backend.admin.activity_log import record_event
from backend.work.evidence import EVIDENCE_SCHEMA, FILE_META_SCHEMA, file_manifest

from backend.database.store import (add_kpi, add_kpi_task, save_task_management, save_kpi_management,
                   revise_workspace_record, save_workspace_records)

ROLES = ("조회자", "작성자", "관리자")
PUBLIC = """id,login,name,role,area,active,temporary,
    EXISTS(SELECT 1 FROM dashboard_access WHERE account_id=account.id) AS dashboard"""


def require(condition):
    if not condition:
        raise PermissionError("이 작업에 필요한 권한이 없어요.")


def password_hash(password, salt=None):
    if not isinstance(password, str) or not 12 <= len(password) <= 128 or not password.strip():
        raise ValueError("비밀번호는 12~128자로 입력하세요.")
    salt = salt or secrets.token_hex(16)
    return salt + ":" + hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 600000).hex()


FAVORITE_SCHEMA = """
CREATE TABLE IF NOT EXISTS task_favorite(
  account_id INTEGER NOT NULL REFERENCES account ON DELETE CASCADE,
  task_id INTEGER NOT NULL REFERENCES task ON DELETE CASCADE,
  PRIMARY KEY(account_id,task_id))
"""


REFERENCE_SCHEMA = """
CREATE TABLE IF NOT EXISTS reference_name(
 field TEXT NOT NULL, original TEXT NOT NULL, official TEXT NOT NULL, PRIMARY KEY(field,original))
"""

PERSONAL_SCHEMA = """
CREATE TABLE IF NOT EXISTS personal_item(
  account_id INTEGER NOT NULL REFERENCES account ON DELETE CASCADE,
  kind TEXT NOT NULL, area TEXT NOT NULL, ref TEXT NOT NULL,
  version INTEGER NOT NULL, payload TEXT, updated TEXT NOT NULL,
  PRIMARY KEY(account_id,kind,area,ref))
"""


class Accounts:
    def __init__(self, db):
        self.db = db
        self.sessions = {}
        self.failures = {}
        db.executescript("""
        CREATE TABLE IF NOT EXISTS account(
          id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, name TEXT UNIQUE NOT NULL,
          role TEXT NOT NULL, area TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
          temporary INTEGER NOT NULL, password TEXT NOT NULL, generation INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS task_member(
          account_id INTEGER REFERENCES account, task_id INTEGER REFERENCES task,
          PRIMARY KEY(account_id,task_id));
        """)
        db.execute(FAVORITE_SCHEMA)
        db.execute(PERSONAL_SCHEMA)
        db.execute(EVIDENCE_SCHEMA)
        db.execute(FILE_META_SCHEMA)
        db.execute(REFERENCE_SCHEMA)
        db.execute(DRAFT_SCHEMA)
        from backend.work.team import install
        install(db)
        self.cookie = "df_" + secrets.token_hex(8)

    def setup(self):
        return not self.db.execute("SELECT 1 FROM account LIMIT 1").fetchone()

    def session(self, headers):
        cookie = SimpleCookie(headers.get("Cookie", "")).get(self.cookie)
        sid = cookie.value if cookie else ""
        uid, expiry, nonce, generation = self.sessions.get(sid, (None, 0, "", None))
        if expiry <= time.monotonic():
            self.sessions.pop(sid, None)
            return sid, None, ""
        user = self.db.execute(f"SELECT {PUBLIC} FROM account WHERE id=? AND active=1 AND generation=?",
                               (uid, generation)).fetchone()
        return sid, dict(user) if user else None, nonce

    def revoke(self, uid):
        self.sessions = {k:v for k,v in self.sessions.items() if v[0] != uid}

    def login_state(self, data):
        login = data["login"].strip().lower()
        now = time.monotonic()
        attempts = [t for t in self.failures.get(login, []) if now-t < 60]
        if len(attempts) >= 5:
            raise ValueError("잠시 후 다시 시도하세요.")
        row = self.db.execute("SELECT * FROM account WHERE login=? AND active=1", (login,)).fetchone()
        expected = row["password"] if row else ""
        return login, now, attempts, row, expected

    def login_salt(self, data):
        return self.login_state(data)[-1].split(":")[0]

    def login(self, data, *, computed=None):
        # Recheck rate limits and the current credential on the database thread.
        login, now, attempts, row, expected = self.login_state(data)
        actual = computed if computed is not None else password_hash(data["password"], expected.split(":")[0])
        if not row or not hmac.compare_digest(actual, expected):
            self.failures[login] = attempts + [now]
            raise ValueError("아이디와 비밀번호 또는 계정 상태를 확인하세요.")
        self.failures.pop(login, None)
        with self.db:
            record_event(self.db,"계정",row["name"],"로그인",login)
        sid = secrets.token_urlsafe(32)
        self.sessions[sid] = (row["id"], now + 28800, secrets.token_urlsafe(24), row["generation"])
        return sid

    def manage(self, user, data):
        action = data["action"]
        setup = action == "setup"
        if setup:
            require(self.setup())
        elif action == "password":
            uid = user["id"]
            old = self.db.execute("SELECT password FROM account WHERE id=?", (uid,)).fetchone()[0]
            if not hmac.compare_digest(old, password_hash(data["current"], old.split(":")[0])):
                raise ValueError("현재 비밀번호를 확인하세요.")
            if data["current"] == data["password"]:
                raise ValueError("기존과 다른 비밀번호를 입력하세요.")
            with self.db:
                self.db.execute("UPDATE account SET password=?,temporary=0,generation=generation+1 WHERE id=?",
                                (password_hash(data["password"]), uid))
                record_event(self.db,"계정",user["name"],"비밀번호 변경",user["name"])
            self.revoke(uid)
            return
        else:
            require(user and user["role"] == "관리자" and not user["temporary"])
        if action == "reassign":
            return self.reassign(user, data)
        role = "관리자" if setup else data["role"]
        dashboard = role != "관리자" and data.get("dashboard") is True
        area = "*" if setup else data["area"].strip()
        if role not in ROLES or not 1 <= len(area) <= 100 or (role == "관리자" and area != "*"):
            raise ValueError("업무 영역을 지정하세요. 관리자는 전체 영역(*)이 필요합니다.")
        with immediate_transaction(self.db):
            if setup:
                require(self.setup())
            if action in ("setup", "create"):
                login, name = data["login"].strip().lower(), data["name"].strip()
                if not re.fullmatch(r"[a-z0-9._-]{2,40}", login) or not 1 <= len(name) <= 80:
                    raise ValueError("아이디는 영문·숫자·점·하이픈·밑줄 2~40자, 이름은 1~80자입니다.")
                if self.db.execute("SELECT 1 FROM account WHERE login=? OR name=?", (login,name)).fetchone():
                    raise ValueError("이미 사용 중인 아이디 또는 이름입니다.")
                added = self.db.execute("INSERT INTO account(login,name,role,area,temporary,password) VALUES(?,?,?,?,?,?)",
                                (login,name,role,area,int(not setup),password_hash(data["password"])))
                if dashboard:
                    self.db.execute("INSERT INTO dashboard_access VALUES(?)", (added.lastrowid,))
                record_event(self.db,"계정",name if setup else user["name"],"관리자 등록" if setup else "계정 발급",
                             f"{name} ({login})",after={"역할":role,"영역":area,"활성":True,"팀장 대시보드":dashboard})
                return
            require(action == "update" and type(data["id"]) is int)
            uid = data["id"]
            tasks = data.get("tasks")
            if type(data.get("active")) is not bool:
                raise ValueError("계정 활성 상태를 확인하세요.")
            if (not isinstance(tasks, list) or any(type(t) is not int or t < 1 for t in tasks)
                    or len(set(tasks)) != len(tasks)):
                raise ValueError("참여 업무 목록을 확인하세요.")
            old = self.db.execute(f"SELECT {PUBLIC} FROM account WHERE id=?", (uid,)).fetchone()
            if not old:
                raise ValueError("변경할 계정을 찾을 수 없습니다.")
            previous = sorted(self.members(old))
            if uid != user["id"]:
                self.db.execute("UPDATE account SET active=?,role=?,area=?,generation=generation+1 WHERE id=?",
                                (int(data["active"]),role,area,uid))
                if data.get("password"):
                    self.db.execute("UPDATE account SET password=?,temporary=1 WHERE id=?",
                                    (password_hash(data["password"]),uid))
            else:
                require(role == "관리자" and area == "*" and data["active"] and not data.get("password"))
            self.db.execute("DELETE FROM dashboard_access WHERE account_id=?", (uid,))
            if dashboard:
                self.db.execute("INSERT INTO dashboard_access VALUES(?)", (uid,))
            self.db.execute("DELETE FROM task_member WHERE account_id=?", (uid,))
            for task_id in tasks:
                require(self.db.execute("SELECT 1 FROM task WHERE id=? AND (?='*' OR area=?)",
                                        (task_id,area,area)).fetchone())
                self.db.execute("INSERT INTO task_member VALUES(?,?)", (uid,task_id))
            record_event(self.db,"계정",user["name"],"계정 변경",f"{old['name']} ({old['login']})",
                         {"역할":old["role"],"영역":old["area"],"활성":bool(old["active"]),"참여 업무 ID":previous,"팀장 대시보드":bool(old["dashboard"])},
                         {"역할":role,"영역":area,"활성":data["active"],"참여 업무 ID":sorted(tasks),"팀장 대시보드":dashboard},
                         "임시 비밀번호 재발급" if data.get("password") else "")
        if uid != user["id"]:
            self.revoke(uid)

    def reassign(self, user, data):
        from backend.work.management import management_event
        from backend.work.profiles import require_active
        require(user and user["role"] == "관리자" and not user["temporary"])
        with immediate_transaction(self.db):
            task = self.db.execute(
                "SELECT t.*, k.closed_on FROM task t LEFT JOIN kpi k ON k.no=t.kpi_no WHERE t.id=?",
                (data["task"],)).fetchone()
            require(task and task["status"] != "완료" and not task["closed_on"])
            require_active(self.db,task["kpi_no"],task["id"])
            before = self.db.execute("SELECT name FROM account WHERE id=? AND active=0", (data["from"],)).fetchone()
            require(before and before["name"] == task["assignee"])
            after = next((p for p in self.candidates(task["area"]) if p["id"] == data["to"]), None)
            require(after)
            self.db.execute("UPDATE task SET assignee=? WHERE id=?", (after["name"],task["id"]))
            self.db.execute("INSERT INTO task_member VALUES(?,?) ON CONFLICT DO NOTHING", (after["id"],task["id"]))
            self.db.execute("DELETE FROM task_member WHERE account_id=? AND task_id=?", (data["from"],task["id"]))
            management_event(self.db,"task",task["id"],"담당 업무 재배정",user["name"],
                             dict(assignee=after["name"],previous=before["name"]))
            record_event(self.db,"업무",user["name"],"담당 업무 재배정",task["title"],
                         {"담당자":before["name"]},{"담당자":after["name"]})

    def directory(self, user):
        require(user["role"] == "관리자")
        users = [dict(r) for r in self.db.execute(f"SELECT {PUBLIC} FROM account ORDER BY id")]
        for item in users:
            item["tasks"] = list(self.members(item))
        return dict(users=users, tasks=[dict(r) for r in self.db.execute(
            "SELECT t.id,t.title,t.area,t.kpi_no,t.assignee,t.status,k.closed_on FROM task t "
                "LEFT JOIN kpi k ON k.no=t.kpi_no ORDER BY t.area,t.title")])

    def members(self, user):
        return {r[0] for r in self.db.execute("SELECT task_id FROM task_member WHERE account_id=?", (user["id"],))}

    def candidates(self, area):
        """People who could edit a task in this area."""
        return [dict(r) for r in self.db.execute(
            "SELECT id,name,area FROM account WHERE active=1 AND role<>'조회자' AND area IN ('*',?) ORDER BY name", (area,))]

    def visible(self, user, kind, key):
        if kind == "task":
            row = self.db.execute("SELECT area FROM task WHERE id=?", (key,)).fetchone()
        elif kind == "kpi":
            row = self.db.execute("SELECT area FROM kpi WHERE no=?", (key,)).fetchone()
        else:
            raise PermissionError()
        require(row and user["area"] in ("*", row["area"]))

    def record(self, user, key):
        row = self.db.execute("SELECT task_id FROM workspace_record WHERE id=?", (key,)).fetchone()
        require(row)
        if row[0] is not None:
            self.visible(user, "task", row[0])
        else:
            require(user["area"] == "*")
        return row[0]

    def scope(self, user, rows, action):
        members = self.members(user) if user["role"] != "조회자" else set()
        if action in ("kpis", "workspace-tasks"):
            field = "kpi_no" if action == "kpis" else "task_id"
            identity = "no" if action == "kpis" else "id"
            revisions = dict(self.db.execute(
                f"SELECT {field}, max(id) FROM management_event WHERE {field} IS NOT NULL GROUP BY {field}"))
        if action == "workspace-tasks":
            favorites = {r[0] for r in self.db.execute(
                "SELECT task_id FROM task_favorite WHERE account_id=?", (user["id"],))}
            people = {}
            for task_id, name in self.db.execute("SELECT m.task_id,a.name FROM task_member m "
                    "JOIN account a ON a.id=m.account_id WHERE a.active=1 ORDER BY a.name"):
                people.setdefault(task_id,[]).append(name)
        if action in ("kpis", "workspace-history"):
            kind = "kpi" if action == "kpis" else "activity"
            starred = {r[0] for r in self.personal(user, kind)}
        result = []
        for row in rows:
            if user["area"] not in ("*", row["area"]):
                continue
            if action in ("kpis", "workspace-tasks"):
                row["revision"] = revisions.get(row[identity], 0)
            if action in ("kpis", "workspace-history"):
                row["favorite"] = str(row.get("no") if action == "kpis" else row["activity_id"]) in starred
            if action == "kpis":
                row["can_manage"] = user["role"] == "관리자" or (
                    user["role"] == "작성자" and row["assignee"] == user["name"])
                for task in row["tasks"]:
                    task["can_edit"] = task["id"] in members
            else:
                row["can_edit"] = row.get("task_id", row.get("id")) in members
                if action == "workspace-tasks":
                    row["favorite"] = row["id"] in favorites
                    row["members"] = people.get(row["id"],[])
            result.append(row)
        return result

    def drafts(self, user):
        if user["role"] == "조회자":
            return []
        return list_drafts(self.db, user)

    def save_draft(self, user, data):
        with immediate_transaction(self.db):
            return save_draft(self.db, user, data)

    def personal(self, user, kind):
        area = user["area"] if kind == "draft" else ""
        return self.db.execute(
            "SELECT ref,payload,version,updated FROM personal_item WHERE account_id=? "
            "AND kind=? AND area=? AND payload IS NOT NULL ORDER BY updated DESC",
            (user["id"], kind, area))

    def kpi_drafts(self, user):
        if user["role"] == "조회자":
            return []
        return [dict(id=key, row=json.loads(payload), version=version, updated=stamp)
                for key, payload, version, stamp in self.personal(user, "draft")]

    def saved_records(self, user):
        ids = [int(row[0]) for row in self.personal(user, "activity")]
        rows = []
        for i in range(0, len(ids), 100):
            rows.extend(workspace_history(self.db, ids=ids[i:i+100], area=user["area"]))
        return self.scope(user, rows, "workspace-history")

    def save_personal(self, user, data):
        kind, ref = data["kind"], data["id"]
        stamp = datetime.now(timezone.utc).isoformat()
        with immediate_transaction(self.db):
            if kind == "draft":
                require(user["role"] != "조회자")
                if not valid_draft_id(ref) or type(data["version"]) is not int:
                    raise ValueError("초안 번호를 확인하세요.")
                key = (user["id"], kind, user["area"], ref)
                row = data["row"]
                if row is not None:
                    if not isinstance(row, dict) or not isinstance(row.get("fields"), dict) or len(json.dumps(row)) > 15000000:
                        raise ValueError("KPI 초안 형식 또는 크기를 확인하세요.")
                    file_manifest(row.get("files", []))
                    require(not row["fields"].get("area") or user["area"] in ("*", row["fields"]["area"].strip()))
                current = self.db.execute(
                    "SELECT version,payload FROM personal_item WHERE account_id=? AND kind=? AND area=? AND ref=?", key
                ).fetchone()
                if (current and current[1] is None) or data["version"] != (current[0] if current else 0):
                    raise DraftConflict("다른 탭에서 변경된 초안입니다. 새로고침하세요.")
                version = data["version"] + 1
                self.db.execute("INSERT INTO personal_item VALUES(?,?,?,?,?,?,?) ON CONFLICT DO UPDATE SET "
                                "version=excluded.version,payload=excluded.payload,updated=excluded.updated",
                                (*key, version, None if row is None else json.dumps(row), stamp))
                return dict(id=ref, version=version, updated=stamp, row=row)
            if kind == "kpi" and isinstance(ref, str):
                self.visible(user, "kpi", ref)
            elif kind == "activity" and type(ref) is int:
                require(workspace_history(self.db, ids=[ref], area=user["area"]))
            else:
                raise ValueError("즐겨찾기 대상을 확인하세요.")
            key = (user["id"], kind, "", str(ref))
            if data["favorite"] is True:
                self.db.execute("INSERT INTO personal_item VALUES(?,?,?,?,1,'{}',?) ON CONFLICT DO NOTHING", (*key, stamp))
            elif data["favorite"] is False:
                self.db.execute("DELETE FROM personal_item WHERE account_id=? AND kind=? AND area=? AND ref=?", key)
            else:
                raise ValueError("즐겨찾기 상태를 확인하세요.")
            return dict(favorite=data["favorite"])

    def selected_people(self, area, chosen):
        if not isinstance(chosen,list) or any(type(key) is not int for key in chosen):
            raise ValueError("공동 참여자를 확인하세요.")
        members = [person for person in self.candidates(area) if person["id"] in chosen]
        if len(members) != len(set(chosen)):
            raise ValueError("공동 참여자는 이 업무 영역의 활성 작성자 중에서 선택하세요.")
        return members

    def register_project(self, user, data):
        tasks = data.get("first_tasks", [])
        if not isinstance(tasks,list) or not all(isinstance(t,dict) for t in tasks):
            raise ValueError("초기 업무를 확인하세요.")
        with immediate_transaction(self.db):
            if data.get("draft_id") is not None:
                changed = self.db.execute(
                    "UPDATE personal_item SET payload=NULL,version=version+1 WHERE account_id=? AND kind='draft' "
                    "AND area=? AND ref=? AND version=? AND payload IS NOT NULL",
                    (user["id"],user["area"],data["draft_id"],data.get("draft_version")))
                if changed.rowcount != 1:
                    raise DraftConflict("다른 탭에서 변경하거나 삭제한 초안입니다. 최신 초안을 다시 열어 주세요.")
            project = add_kpi(self.db,data,actor=user["name"],in_batch=True)
            members = self.selected_people(project["area"],data.get("members",[]))
            for i,task in enumerate(tasks,1):
                try:
                    add_kpi_task(self.db,dict(task,kpi_no=project["no"]),user["id"],user["name"],members,in_batch=True)
                except ValueError as error:
                    raise ValueError(f"초기 업무 {i} · {error} 과제와 업무 모두 저장되지 않았습니다.") from error
            return project

    def write(self, user, action, data):
        if action == "personal":
            return self.save_personal(user, data)
        if action == "task-favorite":
            task_id, favorite = data.get("id"), data.get("favorite")
            if type(task_id) is not int or type(favorite) is not bool:
                raise ValueError("업무 번호와 즐겨찾기 상태를 확인하세요.")
            with immediate_transaction(self.db):
                self.visible(user, "task", task_id)
                sql = ("INSERT INTO task_favorite(account_id,task_id) VALUES(?,?) ON CONFLICT DO NOTHING"
                       if favorite else "DELETE FROM task_favorite WHERE account_id=? AND task_id=?")
                self.db.execute(sql, (user["id"], task_id))
            return {"id":task_id, "favorite":favorite}
        require(user["role"] != "조회자")
        if action == "work-visibility":
            return change_visibility(self.db,data["kind"],data["ref"],data["deleted"],user)
        if action == "workspace-draft":
            return self.save_draft(user, data)
        actor = user["name"]
        if action == "kpis":
            require(user["area"] in ("*", data["area"].strip()))
            if user["role"] != "관리자" and not data.get("assignee","").strip():
                data["assignee"] = actor
            return self.register_project(user,data)
        if action == "kpi-management":
            self.visible(user,"kpi",data["no"])
            owner = self.db.execute("SELECT assignee FROM kpi WHERE no=?", (data["no"],)).fetchone()[0]
            require(user["role"] == "관리자" or owner == actor)
            return save_kpi_management(self.db, dict(data,actor=actor))
        if action == "kpi-tasks":
            if data.get("general") is True:
                area = data["area"].strip()
                require(user["area"] in ("*",area))
                data = dict(data,kpi_no=None)
            else:
                require(isinstance(data.get("kpi_no"),str))
                self.visible(user,"kpi",data["kpi_no"])
                area = self.db.execute("SELECT area FROM kpi WHERE no=?", (data["kpi_no"],)).fetchone()[0]
            members = self.selected_people(area,data.get("members",[]))
            return add_kpi_task(self.db,data,creator=user["id"],actor=actor,members=members)
        members = self.members(user)
        if action == "workspace-revise":
            require(self.record(user,data["id"]) in members)
            return revise_workspace_record(self.db,dict(data,editor=actor))
        if action == "task-management":
            self.visible(user,"task",data["id"])
            require(data["id"] in members)
            return save_task_management(self.db,dict(data,actor=actor))
        require(action == "workspace-records")
        for row in data:
            require(row.get("task_id") in members)
            self.visible(user,"task",row["task_id"])
            row["author"] = actor
        return save_workspace_records(self.db,data,user)
