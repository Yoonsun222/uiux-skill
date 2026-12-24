"""Local single-reviewer tool, bound only to loopback."""

import argparse, json, secrets, webbrowser, threading
from pathlib import Path
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse
from backend.admin.accounts import Accounts, require
from backend.admin.backups import Backups, BackupSchedule
from backend.daily.daily_records import DraftConflict
from backend.daily.history_query import HistorySearch
from backend.admin.incidents import Incidents
from backend.admin.activity_log import record_event
from backend.database.store import connect, dump, upload
from backend.api.routes import authorize, read_api, write_api


from backend.paths import ROOT, default_db

WORKSPACE = ROOT / "frontend" / "index.html"
WEB = WORKSPACE.parent / "web"
ASSETS = {
    file.relative_to(WORKSPACE.parent).as_posix(): file
    for name in ("core", "work", "daily", "history", "admin", "styles", "demo")
    for folder in [WORKSPACE.parent / name]
    if folder.is_dir() and folder.resolve() == folder
    for file in folder.iterdir()
    if file.suffix in (".css", ".js") and file.is_file() and not file.is_symlink()
}


XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


class WorkspaceServer(HTTPServer):
    def service_actions(self):
        self.schedule.poll()
        from datetime import datetime
        now = datetime.now()
        minute = now.replace(second=0, microsecond=0)
        if getattr(self, "last_tick", None) != minute:
            self.last_tick = minute
            try:
                from backend.work.team import snapshot, deliver
                with db:
                    snapshot(db, now)
                    deliver(db, now)
            except Exception as exc:
                incidents.describe("weekly-delivery", exc)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, body, kind="application/json", status=200):
        file = isinstance(body, bytes)
        b = body if file else body.encode("utf8")
        self.send_response(status)
        self.send_header("Content-Type", XLSX if file else kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        if getattr(self, "new_cookie", None):
            self.send_header("Set-Cookie", f"{accounts.cookie}={self.new_cookie}; Path=/{token}/; HttpOnly; SameSite=Strict")
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        self.route(False)

    def do_POST(self):
        self.route(True)

    def route(self, post):
        path = urlparse(self.path)
        if (
            self.headers.get("Host") != host
            or not path.path.startswith("/" + token + "/")
            or (post and self.headers.get("Origin") != "http://" + host)
        ):
            return self.reply("{}", status=403)
        action = path.path.split("/")[-1]
        try:
            sid, user, nonce = accounts.session(self.headers)
            pages = ("workspace", "demo", "account", "")
            asset = ASSETS.get(path.path[len(token)+2:])
            if not post and asset:
                kind = "text/css" if asset.suffix == ".css" else "text/javascript"
                return self.reply(asset.read_text(encoding="utf8"), kind)
            if post and action == "account":
                size = int(self.headers.get("Content-Length", "0"))
                require(0 < size <= 1024 * 1024)
                data = json.loads(self.rfile.read(size))
                op = data["action"]
                if op == "login":
                    self.new_cookie = accounts.login(data)
                    accounts.sessions.pop(sid,None)
                elif op == "setup":
                    accounts.manage(None,data)
                    self.server.schedule.next_poll = 0
                    self.new_cookie = accounts.login(data)
                else:
                    require(user and self.headers.get("X-DeepFlow") == nonce)
                    if op == "logout":
                        accounts.sessions.pop(sid,None)
                        with db:
                            record_event(db,"계정",user["name"],"로그아웃",user["login"])
                    else:
                        accounts.manage(user,data)
                return self.reply("{}")
            if not post and action in pages:
                if not user or user["temporary"] or action == "account":
                    source = (WEB / "account.html")
                elif action in ("workspace","demo"):
                    source = WORKSPACE
                else:
                    require(user["role"] == "관리자")
                    source = (WEB / "review.html")
                session = dict(user=user, setup=accounts.setup(), nonce=nonce)
                if source == WORKSPACE and action == "workspace":
                    session["drafts"] = accounts.drafts(user)
                    session["kpiDrafts"] = accounts.kpi_drafts(user)
                    session["export"] = args.allow_export and user["role"] == "관리자"
                context = dump(session).replace("<", r"\u003c")
                script = "<script>window.dfSession=" + context + ";</script><script src='session.js'></script>"
                html = source.read_text(encoding="utf8")
                if source == WORKSPACE:
                    html = html.replace("<!--session-->", script if action == "workspace" else "")
                else:
                    html = html.replace("<script>",script+"<script>",1)
                return self.reply(html,"text/html")
            if not post and action == "session.js":
                return self.reply((WEB / "session.js").read_text(encoding="utf8"),"text/javascript")
            if not user or user["temporary"]:
                return self.reply(dump({"error":"로그인이 필요합니다."}),status=401)
            if action != "report":
                require(self.headers.get("X-DeepFlow") == nonce)
            authorize(action, user)
            require(action != "export" or args.allow_export)
            if not post:
                result = read_api(action, path, user, db, accounts, backups, self.server.schedule)
                return self.reply(result, "text/html" if action == "report" else "application/json")
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 <= size <= 80 * 1024**2:
                raise ValueError("요청은 합계 80MB 미만으로 나눠 주세요.")
            if action == "backup-restore" and self.server.schedule.running:
                return self.reply(dump({"error": "정기 백업이 끝난 후 복구를 다시 시도하세요."}), status=409)
            result = write_api(action, self.rfile.read(size), self.headers.get("Content-Type", ""),
                               user, db, accounts, backups, self.server.search)
            self.reply(result)
        except DraftConflict as e:
            self.reply(dump({"error": str(e), "latest": getattr(e, "latest", None)}), status=409)
        except ConnectionError:
            # The client has disconnected. Never attempt a second response.
            self.close_connection = True
        except PermissionError as e:
            if e.errno is not None:
                status, problem = incidents.describe(action, e)
                return self.reply(dump(problem), status=status)
            self.reply(dump({"error":"권한이 없거나 세션이 변경됐어요. 로그인과 업무 참여 여부를 확인하세요."}),status=403)
        except Exception as e:
            status, problem = incidents.describe(action, e)
            self.reply(dump(problem), status=status)


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("--demo", action="store_true")
    a.add_argument("--db", type=Path)
    a.add_argument("--workspace", action="store_true", help="DeepFlow 홈에서 시작")
    a.add_argument("--no-browser", action="store_true")
    a.add_argument("--port", type=int, default=0)
    a.add_argument("--backup-hour", type=int, choices=range(24), default=18,
                   help="정기 백업 시각 (PC 현지 시각 0~23, 기본 18)")
    a.add_argument("--allow-export", action="store_true",
                   help="관리자의 확정 기록 Excel 내보내기를 허용 (기본 꺼짐)")
    args = a.parse_args()
    path = args.db or default_db(args.demo)
    incidents = Incidents(path)
    db = connect(path)
    accounts = Accounts(db)
    backups = Backups(db, path)
    if args.demo:
        from backend.migration.demo import varied

        if not db.execute("select 1 from batch").fetchone():
            upload(db, "합성 Daily.xlsx", *varied())
    token = secrets.token_urlsafe(24)
    server = WorkspaceServer(("127.0.0.1", args.port), Handler)
    server.search = HistorySearch(db)
    server.schedule = BackupSchedule(backups, args.backup_hour, incidents)
    host = "127.0.0.1:" + str(server.server_port)
    url = "http://" + host + "/" + token + "/"
    if args.workspace:
        url += "workspace"
    print("DB:", path.resolve(), "\n", url, "\nCtrl+C 종료", flush=True)
    if not args.no_browser:
        threading.Timer(0.4, webbrowser.open, args=(url,)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.schedule.close()
        db.close()
        server.server_close()
