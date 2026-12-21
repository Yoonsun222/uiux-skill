"""Local single-reviewer tool, bound only to loopback."""

import argparse, json, secrets, webbrowser, threading, sys
from pathlib import Path
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse, parse_qs
import patterns
from store import (
    connect, upload, decide, preview, resplit, dump, save_workspace_records,
    workspace_history, workspace_record_versions, revise_workspace_record, list_kpis, add_kpi, add_kpi_task, list_workspace_tasks,
    management_history, save_task_management, save_kpi_management,
)


WORKSPACE = Path(__file__).resolve().parents[2] / "ui" / "DeepFlow_v5.html"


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
            if not post:
                if action == "workspace" and WORKSPACE.is_file():
                    return self.reply(WORKSPACE.read_text(encoding="utf8"), "text/html")
                if not action:
                    return self.reply(
                        Path(__file__)
                        .with_name("review.html")
                        .read_text(encoding="utf8"),
                        "text/html",
                    )
                if action == "kpis":
                    result = list_kpis(db)
                elif action == "management-history":
                    query = parse_qs(path.query)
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
                    result = workspace_record_versions(db, int(parse_qs(path.query)["id"][0]))
                elif action == "workspace-history":
                    result = workspace_history(db, parse_qs(path.query).get("date", [None])[0])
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
                if n > 80 * 1024**2:
                    raise ValueError("요청은 합계 80MB 미만으로 나눠 주세요.")
                body = self.rfile.read(n)
                if action == "upload":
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
                        cfg,
                    )
                elif action == "kpis":
                    result = add_kpi(db, json.loads(body))
                elif action == "task-management":
                    result = save_task_management(db, json.loads(body))
                elif action == "kpi-management":
                    result = save_kpi_management(db, json.loads(body))
                elif action == "kpi-tasks":
                    result = add_kpi_task(db, json.loads(body))
                elif action == "workspace-revise":
                    result = revise_workspace_record(db, json.loads(body))
                elif action == "workspace-records":
                    result = save_workspace_records(db, json.loads(body))
                elif action == "save":
                    result = decide(db, json.loads(body))
                elif action == "split":
                    result = resplit(db, json.loads(body))
                else:
                    raise ValueError("경로 확인")
            self.reply(dump(result))
        except Exception as e:
            self.reply(dump({"error": str(e) or type(e).__name__}), status=400)


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("--demo", action="store_true")
    a.add_argument("--db", type=Path)
    a.add_argument("--workspace", action="store_true", help="DeepFlow 홈에서 시작")
    a.add_argument("--no-browser", action="store_true")
    a.add_argument("--port", type=int, default=0)
    args = a.parse_args()
    path = args.db or Path(__file__).with_name(
        "demo.sqlite3" if args.demo else "deepflow.sqlite3"
    )
    db = connect(path)
    if args.demo:
        from demo import varied

        if not db.execute("select 1 from batch").fetchone():
            upload(db, "합성 Daily.xlsx", *varied())
    token = secrets.token_urlsafe(24)
    server = HTTPServer(("127.0.0.1", args.port), Handler)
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
