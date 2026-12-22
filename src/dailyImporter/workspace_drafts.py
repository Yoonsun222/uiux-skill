"""Private Daily drafts. Callers own the transaction for each write or batch."""

import json
import re


DRAFT_SCHEMA = """
CREATE TABLE IF NOT EXISTS workspace_draft(
  draft_id TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES account ON DELETE CASCADE,
  area TEXT NOT NULL, version INTEGER NOT NULL, payload TEXT)
"""


class DraftConflict(ValueError):
    """A stale edit or conflicting publication must leave stored data intact."""


def valid_draft_id(key):
    return isinstance(key, str) and re.fullmatch("[a-z0-9-]{1,80}", key) is not None


def valid_version(version):
    return type(version) is int and 0 <= version < 2**63 - 1


def list_drafts(db, user):
    return [dict(row=json.loads(row[0]), version=row[1]) for row in db.execute(
        """SELECT payload,version FROM workspace_draft
           WHERE account_id=? AND area=? AND payload IS NOT NULL ORDER BY rowid DESC""",
        (user["id"], user["area"]))]


def _replace(db, user, key, version, payload):
    # Keep the id after deletion so stale tabs cannot recreate the draft.
    return db.execute("""
        UPDATE workspace_draft SET payload=?,version=version+1
        WHERE draft_id=? AND account_id=? AND area=? AND version=? AND payload IS NOT NULL""",
        (payload, key, user["id"], user["area"], version)).rowcount == 1


def save_draft(db, user, data):
    key, version, row = data["id"], data["version"], data["row"]
    if not valid_draft_id(key) or not valid_version(version):
        raise ValueError("초안 번호와 버전을 확인하세요.")
    if row is not None and (not isinstance(row, dict) or row.get("id") != key
                            or not isinstance(row.get("what"), str)
                            or not isinstance(row.get("d"), str)):
        raise ValueError("초안 내용을 확인하세요.")
    payload = json.dumps(row, ensure_ascii=False) if row is not None else None
    if version == 0 and row is not None:
        changed = db.execute("""
            INSERT INTO workspace_draft(draft_id,account_id,area,version,payload)
            SELECT ?,?,?,1,? WHERE NOT EXISTS
            (SELECT 1 FROM workspace_record WHERE draft_id=?) ON CONFLICT DO NOTHING""",
            (key, user["id"], user["area"], payload, key)).rowcount == 1
    else:
        changed = _replace(db, user, key, version, payload)
    if not changed:
        # Only an identical retry may recover a lost acknowledgement.
        previous = db.execute("""
            SELECT payload FROM workspace_draft
            WHERE draft_id=? AND account_id=? AND area=? AND version=?""",
            (key, user["id"], user["area"], version + 1)).fetchone()
        if not previous or previous["payload"] != payload:
            raise DraftConflict("다른 탭에서 변경하거나 삭제한 초안입니다.")
    return dict(version=version + 1)


def consume_draft(db, user, key, version):
    if version is None:
        # Older clients can submit directly only when the id has never been used.
        if db.execute("SELECT 1 FROM workspace_draft WHERE draft_id=?", (key,)).fetchone():
            raise DraftConflict("초안 버전을 확인할 수 없습니다. 새로고침하세요.")
        return
    if not valid_version(version) or version == 0 or not _replace(db, user, key, version, None):
        raise DraftConflict("다른 탭에서 변경하거나 삭제한 초안입니다.")
