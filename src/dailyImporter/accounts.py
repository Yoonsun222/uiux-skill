"""Local accounts, scoped views and server-side authorization for DeepFlow."""
import hashlib
import hmac
import json
import re
import secrets
import time
from http.cookies import SimpleCookie
from daily_records import DraftConflict

from store import (add_kpi, add_kpi_task, save_task_management, save_kpi_management,
                   revise_workspace_record, save_workspace_records)

ROLES = ("조회자", "작성자", "관리자")
PUBLIC = "id,login,name,role,area,active,temporary"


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


DRAFT_SCHEMA = """
CREATE TABLE IF NOT EXISTS workspace_draft(
  draft_id TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES account ON DELETE CASCADE,
  area TEXT NOT NULL, version INTEGER NOT NULL, payload TEXT)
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
        db.execute(DRAFT_SCHEMA)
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

    def login(self, data):
        login = data["login"].strip().lower()
        now = time.monotonic()
        attempts = [t for t in self.failures.get(login, []) if now-t < 60]
        if len(attempts) >= 5:
            raise ValueError("잠시 후 다시 시도하세요.")
        row = self.db.execute("SELECT * FROM account WHERE login=? AND active=1", (login,)).fetchone()
        expected = row["password"] if row else ""
        actual = password_hash(data["password"], expected.split(":")[0])
        if not row or not hmac.compare_digest(actual, expected):
            self.failures[login] = attempts + [now]
            raise ValueError("아이디와 비밀번호 또는 계정 상태를 확인하세요.")
        self.failures.pop(login, None)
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
            self.revoke(uid)
            return
        else:
            require(user and user["role"] == "관리자" and not user["temporary"])
        role = "관리자" if setup else data["role"]
        area = "*" if setup else data["area"].strip()
        if role not in ROLES or not 1 <= len(area) <= 100 or (role == "관리자" and area != "*"):
            raise ValueError("업무 영역을 지정하세요. 관리자는 전체 영역(*)이 필요합니다.")
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            if setup:
                require(self.setup())
            if action in ("setup", "create"):
                login, name = data["login"].strip().lower(), data["name"].strip()
                if not re.fullmatch(r"[a-z0-9._-]{2,40}", login) or not 1 <= len(name) <= 80:
                    raise ValueError("아이디는 영문·숫자·점·하이픈·밑줄 2~40자, 이름은 1~80자입니다.")
                if self.db.execute("SELECT 1 FROM account WHERE login=? OR name=?", (login,name)).fetchone():
                    raise ValueError("이미 사용 중인 아이디 또는 이름입니다.")
                self.db.execute("INSERT INTO account(login,name,role,area,temporary,password) VALUES(?,?,?,?,?,?)",
                                (login,name,role,area,int(not setup),password_hash(data["password"])))
                return
            require(action == "update" and type(data["id"]) is int)
            uid = data["id"]
            tasks = data.get("tasks")
            if type(data.get("active")) is not bool:
                raise ValueError("계정 활성 상태를 확인하세요.")
            if (not isinstance(tasks, list) or any(type(t) is not int or t < 1 for t in tasks)
                    or len(set(tasks)) != len(tasks)):
                raise ValueError("참여 업무 목록을 확인하세요.")
            if not self.db.execute("SELECT 1 FROM account WHERE id=?", (uid,)).fetchone():
                raise ValueError("변경할 계정을 찾을 수 없습니다.")
            if uid != user["id"]:
                self.db.execute("UPDATE account SET active=?,role=?,area=?,generation=generation+1 WHERE id=?",
                                (int(data["active"]),role,area,uid))
                if data.get("password"):
                    self.db.execute("UPDATE account SET password=?,temporary=1 WHERE id=?",
                                    (password_hash(data["password"]),uid))
            else:
                require(role == "관리자" and area == "*" and data["active"] and not data.get("password"))
            self.db.execute("DELETE FROM task_member WHERE account_id=?", (uid,))
            for task_id in tasks:
                require(self.db.execute("SELECT 1 FROM task WHERE id=? AND (?='*' OR area=?)",
                                        (task_id,area,area)).fetchone())
                self.db.execute("INSERT INTO task_member VALUES(?,?)", (uid,task_id))
        if uid != user["id"]:
            self.revoke(uid)

    def directory(self, user):
        require(user["role"] == "관리자")
        users = [dict(r) for r in self.db.execute(f"SELECT {PUBLIC} FROM account ORDER BY id")]
        for item in users:
            item["tasks"] = list(self.members(item))
        return dict(users=users, tasks=[dict(r) for r in self.db.execute(
            "SELECT id,title,area,kpi_no FROM task ORDER BY area,title")])

    def members(self, user):
        return {r[0] for r in self.db.execute("SELECT task_id FROM task_member WHERE account_id=?", (user["id"],))}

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
        if action == "workspace-tasks":
            favorites = {r[0] for r in self.db.execute(
                "SELECT task_id FROM task_favorite WHERE account_id=?", (user["id"],))}
        result = []
        for row in rows:
            if user["area"] not in ("*", row["area"]):
                continue
            if action == "kpis":
                row["can_manage"] = user["role"] == "관리자" or (
                    user["role"] == "작성자" and row["assignee"] == user["name"])
                for task in row["tasks"]:
                    task["can_edit"] = task["id"] in members
            else:
                row["can_edit"] = row.get("task_id", row.get("id")) in members
                if action == "workspace-tasks":
                    row["favorite"] = row["id"] in favorites
            result.append(row)
        return result

    def drafts(self, user):
        if user["role"] == "조회자":
            return []
        return [dict(row=json.loads(row[0]), version=row[1]) for row in self.db.execute(
            """SELECT payload,version FROM workspace_draft
               WHERE account_id=? AND area=? AND payload IS NOT NULL ORDER BY rowid DESC""",
            (user["id"], user["area"]))]

    def save_draft(self, user, data):
        key, version, row = data["id"], data["version"], data["row"]
        if (not isinstance(key, str) or not re.fullmatch("[a-z0-9-]{1,80}", key)
                or type(version) is not int or version < 0):
            raise ValueError("초안 번호와 버전을 확인하세요.")
        if row is not None and (not isinstance(row, dict) or row.get("id") != key
                                or not isinstance(row.get("what"), str)
                                or not isinstance(row.get("d"), str)):
            raise ValueError("초안 내용을 확인하세요.")
        payload = json.dumps(row, ensure_ascii=False) if row is not None else None
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            if version == 0 and row is not None:
                cursor = self.db.execute("""
                    INSERT INTO workspace_draft(draft_id,account_id,area,version,payload)
                    SELECT ?,?,?,1,? WHERE NOT EXISTS
                    (SELECT 1 FROM workspace_record WHERE draft_id=?) ON CONFLICT DO NOTHING""",
                    (key, user["id"], user["area"], payload, key))
            else:
                # Keep the id after deletion so stale tabs cannot recreate the draft.
                cursor = self.db.execute("""
                    UPDATE workspace_draft SET payload=?,version=version+1
                    WHERE draft_id=? AND account_id=? AND area=? AND version=? AND payload IS NOT NULL""",
                    (payload, key, user["id"], user["area"], version))
            if cursor.rowcount != 1:
                raise DraftConflict("다른 탭에서 변경하거나 삭제한 초안입니다.")
        return dict(version=version + 1)

    def write(self, user, action, data):
        if action == "task-favorite":
            task_id, favorite = data.get("id"), data.get("favorite")
            if type(task_id) is not int or type(favorite) is not bool:
                raise ValueError("업무 번호와 즐겨찾기 상태를 확인하세요.")
            with self.db:
                self.db.execute("BEGIN IMMEDIATE")
                self.visible(user, "task", task_id)
                sql = ("INSERT INTO task_favorite(account_id,task_id) VALUES(?,?) ON CONFLICT DO NOTHING"
                       if favorite else "DELETE FROM task_favorite WHERE account_id=? AND task_id=?")
                self.db.execute(sql, (user["id"], task_id))
            return {"id":task_id, "favorite":favorite}
        require(user["role"] != "조회자")
        if action == "workspace-draft":
            return self.save_draft(user, data)
        actor = user["name"]
        if action == "kpis":
            require(user["area"] in ("*", data["area"].strip()))
            if user["role"] != "관리자" and not data.get("assignee","").strip():
                data["assignee"] = actor
            return add_kpi(self.db, data)
        if action == "kpi-management":
            self.visible(user,"kpi",data["no"])
            owner = self.db.execute("SELECT assignee FROM kpi WHERE no=?", (data["no"],)).fetchone()[0]
            require(user["role"] == "관리자" or owner == actor)
            return save_kpi_management(self.db, dict(data,actor=actor))
        if action == "kpi-tasks":
            self.visible(user,"kpi",data["kpi_no"])
            return add_kpi_task(self.db,data,creator=user["id"])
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
