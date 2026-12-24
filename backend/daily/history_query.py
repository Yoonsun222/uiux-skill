"""Scope history before counting, sorting and materializing the requested page."""
from array import array
from collections import OrderedDict
import json
import re
from datetime import date, timedelta

from backend.daily.daily_records import workspace_history
from backend.daily.conditions import DIMENSIONS, matches_dimension
from backend.migration.people import names

PAGE_SIZE = 100
FIELDS = ("task", "body", "observation", "result", "next_action", "area", "author",
          "owners", "sheet", "cell", "method", "memo", "kind", "related_kpis")


def matcher(params):
    terms = params.get("q", "").lower().split()
    mode, scope = params.get("mode", -1), params.get("scope", 0)
    dimensions = {}
    for field, key in DIMENSIONS.items():
        raw = params.get(field) or ""
        parts = [part.strip() for part in raw.lower().split(",") if part.strip()]
        if parts:
            dimensions[key] = parts
    author, member = params.get("author"), params.get("member")
    if not terms and mode < 0 and not dimensions and scope != 1 and not author and not member:
        return None

    def matches(row):
        if author and row.get("author") != author:
            return False
        if member and row.get("author") != member and member not in names(row.get("owners") or ""):
            return False
        if mode >= 0 and mode != row.get("mode"):
            return False
        conditions = row.get("conditions", {})
        names_by_field = params.get("_official", {})
        extra = {}
        if names_by_field:
            for item in row.get("condition_sets") or [conditions]:
                for field,values in names_by_field.items():
                    name = values.get(str(item.get(field) or "").strip())
                    if name:
                        extra.setdefault(field,[]).append(name.lower())
        for key, required in dimensions.items():
            required = [term for term in required if not any(term in official for official in extra.get(key,[]))]
            if not matches_dimension(row, key, required):
                return False
        if scope == 1 and not conditions:
            return False
        if not terms:
            return True
        # Common hits need neither a flattened condition string nor a full record join.
        if scope not in (1, 2) and len(terms) == 1 and terms[0] in (row.get("body") or "").lower():
            return True
        if scope == 2:
            text = (row.get("observation") or "")+" "+(row.get("result") or "")
        else:
            text = " ".join(f"{k} {v}" for k, v in conditions.items())
            if extra:
                text += " " + " ".join(name for values in extra.values() for name in values)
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
    # matches in joined fields must still reach the field matcher.
    literal = next((t for t in params.get("q", "").split() if re.fullmatch("[가-힣0-9-]+", t)), "")
    if not literal:
        # Each dimension must match. Only prefilter case-invariant fragments,
        # retaining escaped JSON for the substring matcher below.
        literal = max((part for key in DIMENSIONS
                       for part in re.findall("[가-힣0-9-]+", params.get(key) or "")),
                      key=len, default="")
    if params.get("_official"):
        literal = ""
    for native, identity, day, source, args in source_queries(area, params):
        if native:
            if literal:
                source += r" AND (instr(r.payload,?) OR instr(r.payload,'\u') OR instr(t.area,?) OR instr(t.kpi_no,?))"
                args.extend([literal]*3)
            rows = db.execute("SELECT r.id,r.work_date,r.payload,t.area,t.kpi_no,r.task_id"+source, args)
            for key, stamp, payload, region, no, task_id in rows:
                if matches(dict(json.loads(payload), area=region, kpi_no=no)):
                    yield stamp, -key, task_id
        else:
            for row in db.execute("SELECT d.*, (SELECT task_id FROM activity WHERE id=d.activity_id) AS linked_task"+source, args):
                if matches(dict(row, conditions=json.loads(row["conditions"]))):
                    yield row["work_date"], row["activity_id"], row["linked_task"]


def ordered_ids(db, area, params, matches):
    hits = sorted(matching_ids(db, area, params, matches),
                  key=lambda x: (x[0], x[1] < 0, abs(x[1])), reverse=True)
    if params.get("groupTasks"):
        # Use the latest match to order groups before slicing the requested page.
        order = {}
        hits.sort(key=lambda hit: order.setdefault(hit[2] or ("unlinked", hit[1]), len(order)))
    return array("q", (key for _, key, _ in hits))


class HistorySearch:
    """Per-server cache of signed IDs only. Always reread visible rows and selections."""
    def __init__(self, db):
        self.db = db
        self.entries = OrderedDict()
        self.version = None

    def clear(self):
        self.entries.clear()

    def page(self, area, params):
        return history_page(self.db, area, params, cache=self)

    def ids(self, area, params, matches):
        db = self.db
        version = (db.total_changes, db.execute("PRAGMA data_version").fetchone()[0])
        if db.in_transaction or version != self.version:
            self.clear()
            self.version = version
        key = (area, json.dumps({k: v for k, v in params.items() if k not in ("page", "selected")},
                                sort_keys=True, ensure_ascii=False))
        if key in self.entries:
            self.entries.move_to_end(key)
            return self.entries[key]
        ids = ordered_ids(db, area, params, matches)
        # At most four 2 MB ID lists. Never retain an uncommitted result.
        if not db.in_transaction and len(ids) <= 250000 and len(key[1]) <= 4096:
            self.entries[key] = ids
            if len(self.entries) > 4:
                self.entries.popitem(last=False)
        return ids


def history_page(db, area, params, *, cache=None):
    if params.get("task") is not None:
        rows = workspace_history(db, task=params["task"], area=area)
        return dict(rows=rows, total=len(rows))
    if params.get("day"):
        return calendar(db, area, params["day"])
    selected = params.get("selected", [])
    if not isinstance(selected, list) or any(type(i) is not int for i in selected):
        raise ValueError("선택한 기록 번호를 확인하세요.")
    matches = matcher(params)
    if params.get("groupTasks") and not matches:
        def matches(row):
            return True
    if matches:
        hits = (cache.ids(area, params, matches) if cache is not None
                else ordered_ids(db, area, params, matches))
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
        ids = hits[offset:offset+PAGE_SIZE]
    else:
        union = " UNION ALL ".join(queries)
        sql = f"SELECT key FROM ({union}) ORDER BY stamp DESC,key<0 DESC,abs(key) DESC LIMIT ? OFFSET ?"
        ids = [row[0] for row in db.execute(sql, [*args,PAGE_SIZE,offset])]
    rows = workspace_history(db, ids=ids, area=area)
    if params.get("groupTasks"):
        positions = {key: i for i, key in enumerate(ids)}
        rows.sort(key=lambda row: positions[row["activity_id"]])
    chosen = []
    for i in range(0,len(selected),PAGE_SIZE):
        chosen.extend(workspace_history(db, ids=selected[i:i+PAGE_SIZE], area=area))
    return dict(rows=rows, total=total, page=page, size=PAGE_SIZE, selected=chosen)
