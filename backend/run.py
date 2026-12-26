"""DeepFlow local launcher and shared authenticated application."""

import argparse, json, os, secrets, webbrowser, threading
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


class Workspace:
    def __init__(self, path, args, host):
        self.host = host
        self.team = bool(args.team_host)
        self.origin = ("https://" if self.team else "http://") + host
        self.token = "team" if self.team else secrets.token_urlsafe(24)
        self.export = args.allow_export
        self.incidents = Incidents(path)
        self.db = connect(path)
        self.accounts = Accounts(self.db)
        if self.team:
            if self.accounts.setup():
                self.db.close()
                raise ValueError("DeepFlow.cmd로 서버 PC에서 먼저 관리자를 등록하세요.")
            self.accounts.cookie = "__Secure-deepflow"
        self.backups = Backups(self.db, path)
        self.search = HistorySearch(self.db)
        self.schedule = BackupSchedule(self.backups, args.backup_hour, self.incidents)

    def close(self):
        self.schedule.close()
        self.db.close()

    def request(self, path, headers, stream, post, computed=None):
        return Request(self, path, headers, stream).route(post, computed)

    def service_actions(self):
        db, incidents = self.db, self.incidents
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


class Request:
    def __init__(self, server, path, headers, stream):
        self.server, self.path, self.headers, self.rfile = server, path, headers, stream
        self.new_cookie = None

    def reply(self, body, kind="application/json", status=200):
        file = isinstance(body, bytes)
        b = body if file else body.encode("utf8")
        headers = {
            "Content-Type": XLSX if file else kind + "; charset=utf-8",
            "Content-Length": str(len(b)), "Cache-Control": "no-store",
            "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
        }
        if self.new_cookie:
            cookie = self.server.accounts.cookie
            flags = "; Secure" if self.server.team else ""
            headers["Set-Cookie"] = (f"{cookie}={self.new_cookie}; Path=/{self.server.token}/; "
                                     f"HttpOnly; SameSite=Strict{flags}")
        return status, headers, b

    def route(self, post, computed=None):
        host, token = self.server.host, self.server.token
        db, accounts = self.server.db, self.server.accounts
        backups, incidents = self.server.backups, self.server.incidents
        path = urlparse(self.path)
        if (
            self.headers.get("Host") != host
            or not path.path.startswith("/" + token + "/")
            or (post and self.headers.get("Origin") != self.server.origin)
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
                    self.new_cookie = accounts.login(data, computed=computed)
                    accounts.sessions.pop(sid,None)
                elif op == "setup":
                    require(not self.server.team)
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
                session = dict(user=user, setup=accounts.setup(), nonce=nonce, team=self.server.team)
                if source == WORKSPACE and action == "workspace":
                    session["drafts"] = accounts.drafts(user)
                    session["kpiDrafts"] = accounts.kpi_drafts(user)
                    session["export"] = self.server.export and user["role"] == "관리자"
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
            require(action != "export" or self.server.export)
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
            return self.reply(result)
        except DraftConflict as e:
            return self.reply(dump({"error": str(e), "latest": getattr(e, "latest", None)}), status=409)
        except PermissionError as e:
            if e.errno is not None:
                status, problem = incidents.describe(action, e)
                return self.reply(dump(problem), status=status)
            return self.reply(dump({"error":"권한이 없거나 세션이 변경됐어요. 로그인과 업무 참여 여부를 확인하세요."}),status=403)
        except Exception as e:
            status, problem = incidents.describe(action, e)
            return self.reply(dump(problem), status=status)


class WorkspaceServer(HTTPServer):
    def service_actions(self):
        self.workspace.service_actions()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        self.respond(False)

    def do_POST(self):
        self.respond(True)

    def respond(self, post):
        try:
            status, headers, body = self.server.workspace.request(self.path, self.headers, self.rfile, post)
            self.send_response(status)
            for name, value in headers.items():
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(body)
        except ConnectionError:
            self.close_connection = True


def lock_database(path):
    """Keep one server in charge of sessions, cache invalidation and backup restore."""
    lock = Path(str(path.resolve()) + ".server.lock").open("a+b")
    try:
        lock.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as exc:
        lock.close()
        raise ValueError("동일한 DB의 서버가 이미 실행 중이거나 잠금 권한이 없습니다.") from exc
    return lock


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
    a.add_argument("--team-host", help="팀원이 접속할 HTTPS 호스트 이름 또는 IPv4")
    a.add_argument("--bind", help="서버의 사내망 IPv4 주소")
    a.add_argument("--cert", type=Path, help="인증서 체인 PEM")
    a.add_argument("--key", type=Path, help="인증서 개인키 PEM")
    a.add_argument("--team-config", type=Path, help="팀 서버 JSON 설정")
    args = a.parse_args()
    if args.team_config:
        from backend.team_server import configure
        try:
            configure(args)
        except (ValueError, OSError) as error:
            a.error(str(error))
    path = args.db or default_db(args.demo)
    try:
        server_lock = lock_database(path)
    except (ValueError, OSError) as error:
        a.error(str(error))
    if args.team_host or args.bind or args.cert or args.key:
        from backend.team_server import serve
        try:
            serve(path, args, Workspace)
        except (ValueError, OSError) as error:
            a.error(str(error))
        raise SystemExit
    server = WorkspaceServer(("127.0.0.1", args.port), Handler)
    app = server.workspace = Workspace(path, args, "127.0.0.1:" + str(server.server_port))
    if args.demo:
        from backend.migration.demo import varied
        if not app.db.execute("select 1 from batch").fetchone():
            upload(app.db, "합성 Daily.xlsx", *varied())
    url = app.origin + "/" + app.token + "/"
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
        app.close()
        server.server_close()
