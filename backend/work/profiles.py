"""Sparse defaults and reversible removal without rewriting Daily snapshots."""
import json

from backend.daily.conditions import validate_defaults
from backend.database.connection import dump


def profile(db, kind, ref):
    row = db.execute("SELECT defaults,deleted FROM work_profile WHERE kind=? AND ref=?",
                     (kind,str(ref))).fetchone()
    return (json.loads(row[0]), bool(row[1])) if row else ({}, False)


def require_active(db, no, task=None):
    if ((no is not None and profile(db,"kpi",no)[1])
            or (task is not None and profile(db,"task",task)[1])):
        raise ValueError("삭제된 KPI 또는 업무입니다. 휴지통에서 먼저 복원하세요.")


def save_defaults(db, kind, ref, data):
    if "defaults" not in data:
        return None
    values = validate_defaults(data["defaults"])
    old, deleted = profile(db, kind, ref)
    if deleted:
        raise ValueError("먼저 휴지통에서 복원하세요.")
    if old == values:
        return None
    db.execute("""INSERT INTO work_profile(kind,ref,defaults) VALUES(?,?,?)
                  ON CONFLICT(kind,ref) DO UPDATE SET defaults=excluded.defaults""",
               (kind,str(ref),dump(values)))
    return {"기존 조건":old, "기본 조건":values}


def profiles(db):
    return {(r["kind"],r["ref"]):(json.loads(r["defaults"]),bool(r["deleted"]))
            for r in db.execute("SELECT * FROM work_profile")}


def decorate(row, index, kind):
    item = dict(row)
    ref = item["no"] if kind=="kpi" else str(item["id"])
    own, deleted = index.get((kind,ref), ({},False))
    parent, hidden = index.get(("kpi",item.get("kpi_no")), ({},False))
    item.update(defaults=own, inherited=parent, effective={**parent,**own},
                deleted=deleted, parent_deleted=hidden)
    return item
