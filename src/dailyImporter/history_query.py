"""Scope history before counting, sorting and materializing the requested page."""
import json
import re
from datetime import date, timedelta

from daily_records import workspace_history

PAGE_SIZE = 100
DIMENSIONS = {"unit": "호기", "recipe": "Recipe", "step": "Step", "sensor": "Sensor"}
FIELDS = ("task", "body", "observation", "result", "next_action", "area", "author",
          "owners", "sheet", "cell", "method", "memo", "kind", "related_kpis")


def matcher(params):
    terms = params.get("q", "").lower().split()
    mode, scope = params.get("mode", -1), params.get("scope", 0)
    dimensions = {key: {t.strip() for t in params[field].lower().split(",")}
                  for field, key in DIMENSIONS.items() if params.get(field)}
    if not terms and mode < 0 and not dimensions and scope != 1:
        return None

    def matches(row):
        if mode >= 0 and mode != row.get("mode"):
            return False
        conditions = row.get("conditions", {})
        for key, required in dimensions.items():
            values = re.split("[,/]", str(conditions.get(key, "")).lower())
            if not required.issubset(v.strip() for v in values):
                return False
        if scope == 1 and not conditions:
            return False
        if not terms:
            return True
        if scope == 2:
            text = (row.get("observation") or "")+" "+(row.get("result") or "")
        else:
            text = " ".join(f"{k} {v}" for k, v in conditions.items())
            if scope != 1:
                text += " " + " ".join(str(row.get(k) or "") for k in FIELDS)
                if row.get("kpi_no"):
                    text += " #" + row["kpi_no"]
        text = text.lower()
        return all(term in text for term in terms)
    return matches


def source_queries(area, params):
    for native, source, identity, day, region in (
        (True, "workspace_record r LEFT JOIN task t ON t.id=r.task_id", "-r.id", "r.work_date", "t.area"),
        (False, "daily_people d", "d.activity_id", "d.work_date", "d.area"),
    ):
        clauses, args = [], []
        if area != "*":
            clauses.append(region+"=?")
            args.append(area)
        for field, op in (("start", ">="), ("end", "<=")):
            if params.get(field):
                clauses.append(day+op+"?")
                args.append(params[field])
        where = " AND ".join(clauses) or "1"
        yield native, identity, day, f" FROM {source} WHERE {where}", args


def calendar(db, area, day):
    current = date.fromisoformat(day)
    start = current - timedelta(days=current.weekday())
    counts, latest = {}, ""
    for _, _, column, source, args in source_queries(area, {}):
        last = db.execute(f"SELECT MAX({column})"+source, args).fetchone()[0]
        latest = max(latest, last or "")
        sql = f"SELECT {column},COUNT(*)"+source+f" AND {column} BETWEEN ? AND ? GROUP BY {column}"
        for key, count in db.execute(sql, [*args, start.isoformat(), (start+timedelta(days=6)).isoformat()]):
            counts[key] = counts.get(key, 0) + count
    rows = workspace_history(db, day, area=area)
    return dict(counts=counts, latest=latest, rows=rows, total=len(rows))


def matching_ids(db, area, params, matches):
    # Use a literal token only as a necessary condition. Escaped JSON and
    # matches in joined fields must still reach the exact field matcher.
    literal = next((t for t in params.get("q", "").split() if re.fullmatch("[가-힣0-9-]+", t)), "")
    for native, identity, day, source, args in source_queries(area, params):
        if native:
            if literal:
                source += r" AND (instr(r.payload,?) OR instr(r.payload,'\u') OR instr(t.area,?) OR instr(t.kpi_no,?))"
                args.extend([literal]*3)
            rows = db.execute("SELECT r.id,r.work_date,r.payload,t.area,t.kpi_no"+source, args)
            for key, stamp, payload, region, no in rows:
                if matches(dict(json.loads(payload), area=region, kpi_no=no)):
                    yield stamp, -key
        else:
            for row in db.execute("SELECT d.*"+source, args):
                if matches(dict(row, conditions=json.loads(row["conditions"]))):
                    yield row["work_date"], row["activity_id"]


def history_page(db, area, params):
    if params.get("task") is not None:
        rows = workspace_history(db, task=params["task"], area=area)
        return dict(rows=rows, total=len(rows))
    if params.get("day"):
        return calendar(db, area, params["day"])
    selected = params.get("selected", [])
    if not isinstance(selected, list) or any(type(i) is not int for i in selected):
        raise ValueError("선택한 기록 번호를 확인하세요.")
    matches = matcher(params)
    if matches:
        hits = sorted(matching_ids(db, area, params, matches),
                      key=lambda x: (x[0], x[1]<0, abs(x[1])), reverse=True)
        total = len(hits)
    else:
        queries, args = [], []
        total = 0
        for _, identity, day, source, values in source_queries(area, params):
            total += db.execute("SELECT COUNT(*)"+source, values).fetchone()[0]
            queries.append(f"SELECT {identity} AS key,{day} AS stamp"+source)
            args.extend(values)
    page = min(max(1,int(params.get("page",1))), max(1,(total+PAGE_SIZE-1)//PAGE_SIZE))
    offset = (page-1)*PAGE_SIZE
    if matches:
        ids = [key for _,key in hits[offset:offset+PAGE_SIZE]]
    else:
        union = " UNION ALL ".join(queries)
        sql = f"SELECT key FROM ({union}) ORDER BY stamp DESC,key<0 DESC,abs(key) DESC LIMIT ? OFFSET ?"
        ids = [row[0] for row in db.execute(sql, [*args,PAGE_SIZE,offset])]
    rows = workspace_history(db, ids=ids, area=area)
    chosen = []
    for i in range(0,len(selected),PAGE_SIZE):
        chosen.extend(workspace_history(db, ids=selected[i:i+PAGE_SIZE], area=area))
    return dict(rows=rows, total=total, page=page, size=PAGE_SIZE, selected=chosen)
