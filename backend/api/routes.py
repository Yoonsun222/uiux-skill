"""Authenticated workspace API. HTTP session and CSRF checks stay in run.py."""
import json
from email.parser import BytesParser
from email.policy import default
from urllib.parse import parse_qs

from backend.migration import patterns
from backend.admin.accounts import require
from backend.admin.activity_log import activity_page
from backend.daily.export import export
from backend.database.store import (
    upload, decide, preview, resplit, dump,
    workspace_history, workspace_record_versions, list_kpis, list_workspace_tasks,
    management_history,
)


def authorize(action, user):
    if action in ("upload","split","save","jobs","patterns","data","daily","report","directory",
                  "backups","backup-preview","backup-restore","activity-log",
                  "import-pending","export"):
        require(user["role"] == "관리자")


def read_api(action, path, user, db, accounts, backups, schedule):
    if action == "backups":
        result = backups.listing()
        result.update(hour=schedule.hour, error=schedule.error, running=schedule.running)
    elif action == "directory":
        result = accounts.directory(user)
    elif action == "trash":
        require(user["role"] != "조회자")
        groups = accounts.scope(user,list_kpis(db,trash=True),"kpis")
        tasks = accounts.scope(user,list_workspace_tasks(db,trash=True),"workspace-tasks")
        result = dict(kpis=[k for k in groups if k["can_manage"]],
                      tasks=[t for t in tasks if t["can_edit"] or user["role"]=="관리자"])
    elif action == "kpis":
        result = list_kpis(db)
    elif action == "management-history":
        query = parse_qs(path.query)
        accounts.visible(user, query["kind"][0], query["id"][0])
        result = management_history(db, query["kind"][0], query["id"][0])
    elif action == "workspace-tasks":
        result = list_workspace_tasks(db)
    elif action == "people":
        require(user["role"] != "조회자")
        no = parse_qs(path.query).get("kpi", [""])[0]
        if no:
            accounts.visible(user, "kpi", no)
            area = db.execute("SELECT area FROM kpi WHERE no=?", (no,)).fetchone()[0]
        else:
            area = parse_qs(path.query)["area"][0]
            require(user["area"] in ("*", area))
        result = [{key: person[key] for key in ("id","name")} for person in accounts.candidates(area)
                  if person["id"] != user["id"]]
    elif action == "import-pending":
        result = dict(pending=db.execute("SELECT COUNT(*) FROM fragment WHERE decision='대기'").fetchone()[0])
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
        return patterns.html(report)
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
    if action in ("kpis","workspace-history","workspace-tasks"):
        result = accounts.scope(user,result,action)
    return dump(result)


def write_api(action, body, content_type, user, db, accounts, backups, search):
    if action == "export":
        return export(db, user, json.loads(body))
    if action == "activity-log":
        result = activity_page(db,user,json.loads(body))
    elif action == "history-page":
        result = search.page(user["area"], json.loads(body))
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
        search.clear()
        result = backups.restore(data["name"],actor=user["name"])
        accounts.sessions.clear()
    elif action == "upload":
        result = import_upload(db, content_type, body, user["name"])
    elif action in ("work-visibility","kpis","task-management","kpi-management","kpi-tasks","workspace-revise","workspace-records","task-favorite","workspace-draft"):
        result = accounts.write(user,action,json.loads(body))
    elif action == "save":
        result = decide(db, dict(json.loads(body), reviewer=user["name"]))
    elif action == "split":
        result = resplit(db, dict(json.loads(body), reviewer=user["name"]))
    else:
        raise ValueError("경로 확인")
    return dump(result)


def import_upload(db, content_type, body, actor):
    msg = BytesParser(policy=default).parsebytes(
        (
            "Content-Type: " + content_type + "\r\n\r\n"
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
    return upload(
        db,
        parts["daily"].get_filename(),
        parts["daily"].get_payload(decode=True),
        parts["master"].get_payload(decode=True) if "master" in parts else b"",
        cfg, actor=actor,
    )
