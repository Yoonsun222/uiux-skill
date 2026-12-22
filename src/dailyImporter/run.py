"""Local single-reviewer tool, bound only to loopback."""

import argparse, json, secrets, webbrowser, threading, sys
from pathlib import Path
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse, parse_qs
import patterns
from accounts import Accounts, require
from backups import Backups, BackupSchedule
from daily_records import DraftConflict
from history_query import history_page
from incidents import Incidents
from activity_log import activity_page, record_event
from store import (
    connect, upload, decide, preview, resplit, dump,
    workspace_history, workspace_record_versions, list_kpis, list_workspace_tasks,
    management_history,
)


WORKSPACE = Path(__file__).resolve().parents[2] / "ui" / "DeepFlow_v5.html"
ASSETS = {
    "workspace/" + file.name: file
    for file in (WORKSPACE.parent / "workspace").iterdir()
    if file.suffix in (".css", ".js") and file.is_file() and not file.is_symlink()
}


class WorkspaceServer(HTTPServer):
    def service_actions(self):
        self.schedule.poll()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, body, kind="application/json", status=200):
        b = body.encode("utf8")
        self.send_response(status)
        self.send_header("Content-Type", kind + "; charset=utf-8")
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
                    source = Path(__file__).with_name("account.html")
                elif action in ("workspace","demo"):
                    source = WORKSPACE
                else:
                    require(user["role"] == "관리자")
                    source = Path(__file__).with_name("review.html")
                session = dict(user=user, setup=accounts.setup(), nonce=nonce)
                if source == WORKSPACE and action == "workspace":
                    session["drafts"] = accounts.drafts(user)
                context = dump(session).replace("<", r"\u003c")
                script = "<script>window.dfSession=" + context + ";</script><script src='session.js'></script>"
                html = source.read_text(encoding="utf8")
                if source == WORKSPACE:
                    html = html.replace("<!--session-->", script if action == "workspace" else "")
                else:
                    html = html.replace("<script>",script+"<script>",1)
                return self.reply(html,"text/html")
            if not post and action == "session.js":
                return self.reply(Path(__file__).with_name("session.js").read_text(encoding="utf8"),"text/javascript")
            if not user or user["temporary"]:
                return self.reply(dump({"error":"로그인이 필요합니다."}),status=401)
            if action != "report":
                require(self.headers.get("X-DeepFlow") == nonce)
            if action in ("upload","split","save","jobs","patterns","data","daily","report","directory",
                          "backups","backup-preview","backup-restore","activity-log"):
                require(user["role"] == "관리자")
            if not post:
                if action == "backups":
                    result = backups.listing()
                    result.update(hour=self.server.schedule.hour, error=self.server.schedule.error)
                elif action == "directory":
                    result = accounts.directory(user)
                elif action == "kpis":
                    result = list_kpis(db)
                elif action == "management-history":
                    query = parse_qs(path.query)
                    accounts.visible(user, query["kind"][0], query["id"][0])
                    result = management_history(db, query["kind"][0], query["id"][0])
                elif action == "workspace-tasks":
                    result = list_workspace_tasks(db)
                elif action == "jobs":
                    result = [
                        dict(r)
                        for r in db.execute(
                            "SELECT id,filename FROM batch ORDER BY id DESC"
                        )
                    ]
                elif action == "data":
                    result = preview(db, int(parse_qs(path.query)["b"][0]))
                elif action=="patterns":
                    report=patterns.original(db,int(parse_qs(path.query)["b"][0]))
                    result={"view":patterns.render(report,True),"css":patterns.CSS,
                            "sets":[{k:s[k] for k in ("members","shape_ids")} for s in [report["total"]]+report["sheets"]]}
                elif action=="report":
                    report=patterns.original(db,int(parse_qs(path.query)["b"][0]))
                    return self.reply(patterns.html(report),"text/html")
                elif action == "workspace-versions":
                    accounts.record(user, int(parse_qs(path.query)["id"][0]))
                    result = workspace_record_versions(db, int(parse_qs(path.query)["id"][0]))
                elif action == "workspace-history":
                    result = workspace_history(db, parse_qs(path.query).get("date", [None])[0], area=user["area"])
                elif action == "daily":
                    result = [
                        dict(r)
                        for r in db.execute(
                            "SELECT * FROM daily_people ORDER BY work_date DESC,activity_id DESC"
                        )
                    ]
                else:
                    raise ValueError("경로 확인")
            else:
                n = int(self.headers.get("Content-Length", "0"))
                if n < 0 or n > 80 * 1024**2:
                    raise ValueError("요청은 합계 80MB 미만으로 나눠 주세요.")
                body = self.rfile.read(n)
                if action == "activity-log":
                    result = activity_page(db,user,json.loads(body))
                elif action == "history-page":
                    result = history_page(db, user["area"], json.loads(body))
                    for field in ("rows", "selected"):
                        if field in result:
                            result[field] = accounts.scope(user,result[field],"workspace-history")
                elif action == "backups":
                    result = backups.create(actor=user["name"])
                elif action == "backup-preview":
                    result = backups.preview(json.loads(body)["name"])
                elif action == "backup-restore":
                    data = json.loads(body)
                    if data.get("confirmation") != "복구":
                        raise ValueError("복구 확인 문구를 입력하세요.")
                    result = backups.restore(data["name"],actor=user["name"])
                    accounts.sessions.clear()
                elif action == "upload":
                    msg = BytesParser(policy=default).parsebytes(
                        (
                            "Content-Type: " + self.headers["Content-Type"] + "\r\n\r\n"
                        ).encode()
                        + body
                    )
                    parts = {
                        p.get_param("name", header="content-disposition"): p
                        for p in msg.iter_parts()
                    }
                    cfg = json.loads(
                        parts["cfg"].get_payload(decode=True).decode("utf8") or "{}"
                    )
                    if "year" in parts:
                        year=parts["year"].get_payload(decode=True).strip()
                        if year: cfg["year"]=int(year)
                    if "fromyear" in parts:
                        start=parts["fromyear"].get_payload(decode=True).strip()
                        end=parts["toyear"].get_payload(decode=True).strip()
                        if start or end:
                            if not start or not end: raise ValueError("시작 연도와 종료 연도를 모두 입력하세요.")
                            if cfg.get("year"): raise ValueError("단일 연도와 추정 범위 중 하나만 입력하세요.")
                            cfg["year_range"]=[int(start),int(end)]
                    result = upload(
                        db,
                        parts["daily"].get_filename(),
                        parts["daily"].get_payload(decode=True),
                        parts["master"].get_payload(decode=True) if "master" in parts else b"",
                        cfg, actor=user["name"],
                    )
                elif action in ("kpis","task-management","kpi-management","kpi-tasks","workspace-revise","workspace-records","task-favorite","workspace-draft"):
                    result = accounts.write(user,action,json.loads(body))
                elif action == "save":
                    result = decide(db, dict(json.loads(body), reviewer=user["name"]))
                elif action == "split":
                    result = resplit(db, dict(json.loads(body), reviewer=user["name"]))
                else:
                    raise ValueError("경로 확인")
            if not post and action in ("kpis","workspace-history","workspace-tasks"):
                result = accounts.scope(user,result,action)
            self.reply(dump(result))
        except DraftConflict as e:
            self.reply(dump({"error": str(e)}), status=409)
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
    args = a.parse_args()
    path = args.db or Path(__file__).with_name(
        "demo.sqlite3" if args.demo else "deepflow.sqlite3"
    )
    incidents = Incidents(path)
    db = connect(path)
    accounts = Accounts(db)
    backups = Backups(db, path)
    if args.demo:
        from demo import varied

        if not db.execute("select 1 from batch").fetchone():
            upload(db, "합성 Daily.xlsx", *varied())
    token = secrets.token_urlsafe(24)
    server = WorkspaceServer(("127.0.0.1", args.port), Handler)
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
        db.close()
        server.server_close()
