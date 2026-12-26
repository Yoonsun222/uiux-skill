"""Verified online SQLite snapshots and recovery to a separate file."""
import argparse
import hashlib
import json
import os
import re
import secrets
import sqlite3
import time
import threading
from contextlib import closing, contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from backend.daily.conditions import record_conditions, validate_defaults
from backend.database.connection import PROFILE_SCHEMA, SCHEDULE_SCHEMA, PURPOSE_SCHEMA
from backend.admin.activity_log import ensure_log, record_event

NAME = re.compile(r"(manual|safety|scheduled)-(\d{8}-\d{6}-\d{6})-([a-f0-9]{64})\.sqlite3")
STAMP = "%Y%m%d-%H%M%S-%f"


def checksum(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def schema(db):
    return [tuple(row) for row in db.execute(
        "SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name")]


def check_payloads(db, tables):
    # SQLite integrity_check cannot validate application data stored as JSON text.
    fields = (
        ("activity_log", "changes", dict),
        ("workspace_record", "payload", dict),
        ("workspace_record_history", "previous_payload", dict),
        ("management_event", "detail", dict),
        ("fragment", "payload", dict),
        ("revision", "conditions", dict),
        ("work_profile", "defaults", dict),
        ("batch", "registry", dict),
        ("batch", "mapping", dict),
        ("batch", "warnings", list),
        ("workspace_draft", "payload", dict),
        ("personal_item", "payload", dict),
    )
    for table, column, expected in fields:
        if table not in tables:
            continue
        identity = "draft_id" if table == "workspace_draft" else "rowid"
        for key, raw in db.execute(f"SELECT {identity},{column} FROM {table}"):
            # Deleted drafts and older batches can have no stored JSON.
            if raw is None and table in ("batch", "workspace_draft", "personal_item"):
                continue
            try:
                value = json.loads(raw)
                if not isinstance(value, expected):
                    raise ValueError()
                if table == "work_profile":
                    validate_defaults(value)
                if table == "workspace_draft" and (value.get("id") != key
                        or not isinstance(value.get("d"), str) or not isinstance(value.get("what"), str)):
                    raise ValueError()
                if table in ("workspace_record", "workspace_record_history") and (
                        not isinstance(value.get("body"), str) or not isinstance(value.get("conditions", {}), dict)):
                    raise ValueError()
                if table in ("workspace_record", "workspace_record_history") and "condition_sets" in value:
                    if "conditions" not in value:
                        raise ValueError()
                    record_conditions(value)
            except (ValueError, TypeError, RecursionError) as exc:
                raise ValueError(f"백업 데이터 형식 오류 · {table}.{column} · {key}") from exc


def inspect(db, expected):
    if schema(db) != expected:
        raise ValueError("현재 DeepFlow DB와 구조가 다른 백업입니다.")
    if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
        raise ValueError("DB 무결성 검사에 실패했습니다.")
    if db.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("연결이 끊긴 데이터가 있습니다.")
    tables = {entry[1] for entry in expected if entry[0] == "table"}
    check_payloads(db, tables)
    admins = [r[0] for r in db.execute(
        "SELECT login FROM account WHERE active=1 AND role='관리자' AND temporary=0 ORDER BY login")]
    if not admins:
        raise ValueError("로그인 가능한 관리자가 없는 백업입니다.")
    counts = {table: db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
              for table in ("kpi", "task", "workspace_record", "activity", "batch", "account")}
    counts["workspace_draft"] = (db.execute(
        "SELECT COUNT(*) FROM workspace_draft WHERE payload IS NOT NULL"
    ).fetchone()[0] if "workspace_draft" in tables else 0)
    return dict(counts=counts, admins=admins)


def copy_db(source, target, *, incremental=False):
    started = time.monotonic()

    def progress(status, remaining, total):
        if incremental and remaining and time.monotonic() - started > 120:
            raise ValueError("정기 백업 복사가 2분을 초과했습니다. 다음 주기에 다시 시도합니다.")
        if status in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED) and time.monotonic() - started > 10:
            raise ValueError("DB가 사용 중입니다. 다른 실행 창을 닫고 다시 시도하세요.")

    source.backup(target, pages=256 if incremental else -1, progress=progress)


@contextmanager
def verified(path, expected):
    match = NAME.fullmatch(path.name)
    if not match or path.is_symlink() or not path.is_file():
        raise ValueError("백업 파일을 찾을 수 없습니다.")
    if checksum(path) != match[3]:
        raise ValueError("백업 파일이 생성 후 변경되었거나 손상되었습니다.")
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)) as source:
        source.execute("PRAGMA trusted_schema=OFF")
        prior = schema(source)
        legacy = [[entry for entry in expected if entry[1] not in missing | log | profile | schedule | personal | additions | team | library]
                  for library in (set(), {"knowledge_case","dashboard_access"})
                  for team in (set(), {"task_comment","monthly_progress","weekly_delivery","weekly_setting"})
                  for additions in (set(), {"evidence_meta","reference_name"})
                  for personal in (set(), {"personal_item", "evidence", "task_purpose"})
                  for missing in (set(), {"workspace_draft"}, {"workspace_draft", "task_favorite"})
                  for log in (set(), {"activity_log"})
                  for profile in (set(), {"work_profile"})
                  for schedule in (set(), {"task_schedule"})]
        if prior != expected and prior in legacy:
            # Upgrade only the known previous schema, never the original snapshot.
            from backend.admin.accounts import FAVORITE_SCHEMA, PERSONAL_SCHEMA, EVIDENCE_SCHEMA, FILE_META_SCHEMA, REFERENCE_SCHEMA
            from backend.daily.workspace_drafts import DRAFT_SCHEMA
            inspect(source, prior)
            with closing(sqlite3.connect("")) as upgraded:
                copy_db(source, upgraded)
                upgraded.execute(FAVORITE_SCHEMA)
                upgraded.execute(PERSONAL_SCHEMA)
                upgraded.execute(EVIDENCE_SCHEMA)
                upgraded.execute(FILE_META_SCHEMA)
                upgraded.execute(REFERENCE_SCHEMA)
                from backend.work.team import install
                install(upgraded)
                upgraded.execute(DRAFT_SCHEMA)
                upgraded.execute(PROFILE_SCHEMA)
                upgraded.execute(SCHEDULE_SCHEMA)
                upgraded.execute(PURPOSE_SCHEMA)
                with upgraded:
                    ensure_log(upgraded)
                yield upgraded, inspect(upgraded, expected)
        else:
            yield source, inspect(source, expected)


class Backups:
    def __init__(self, db, path):
        self.db = db
        path = Path(path).resolve()
        self.path = path
        self.folder = path.with_name(path.name + ".backups")
        self.expected = schema(db)

    def listing(self):
        items = []
        if self.folder.exists():
            for file in self.folder.iterdir():
                match = NAME.fullmatch(file.name)
                if match and not file.is_symlink() and file.is_file():
                    items.append(dict(name=file.name, kind=match[1], stamp=match[2], size=file.stat().st_size))
        return dict(folder=str(self.folder), items=sorted(items,key=lambda x:x["stamp"],reverse=True))

    def create(self, kind="manual", now=None, actor=None):
        self.folder.mkdir(mode=0o700, exist_ok=True)
        stamp = (now or datetime.now()).strftime(STAMP)
        tmp = self.folder / (secrets.token_hex(16) + ".partial")
        try:
            with closing(sqlite3.connect(tmp)) as target:
                copy_db(self.db, target, incremental=kind == "scheduled")
                summary = inspect(target, self.expected)
            name = f"{kind}-{stamp}-{checksum(tmp)}.sqlite3"
            tmp.rename(self.folder / name)
            if actor:
                label = {"manual":"수동 백업","scheduled":"정기 백업","safety":"복구 전 자동 백업"}[kind]
                with self.db:
                    record_event(self.db, "백업", actor, label, name)
            return dict(name=name, **summary)
        finally:
            tmp.unlink(missing_ok=True)

    def open(self, name):
        if not isinstance(name, str) or not NAME.fullmatch(name):
            raise ValueError("목록에서 백업을 선택하세요.")
        return verified(self.folder / name, self.expected)

    def preview(self, name):
        with self.open(name) as (_, summary):
            return summary

    def restore(self, name, actor="시스템"):
        with self.open(name) as (source, summary):
            safety = self.create("safety",actor=actor)
            # Prepare the restored timeline before replacing the live DB.
            with closing(sqlite3.connect("")) as staged:
                copy_db(source, staged)
                with staged:
                    record_event(staged,"백업",actor,"복구 전 자동 백업",safety["name"])
                    record_event(staged,"백업",actor,"DB 복구",name,reason="복구 전 백업 · "+safety["name"])
                copy_db(staged, self.db)
            return dict(safety=safety["name"], **summary)


class BackupSchedule:
    """One verified snapshot per local daily interval, including on restart."""
    def __init__(self, backups, hour, incidents=None):
        self.backups = backups
        self.incidents = incidents
        self.hour = hour
        self.error = None
        self.completed = None
        self.next_poll = 0
        self.worker = None

    @property
    def running(self):
        return self.worker is not None and self.worker.is_alive()

    def interval(self, now):
        start = now.replace(hour=self.hour, minute=0, second=0, microsecond=0)
        return start if now >= start else start - timedelta(days=1)

    def poll(self):
        # Only the HTTP thread starts workers. Never share its SQLite connection.
        if time.monotonic() < self.next_poll or self.running:
            return
        self.next_poll = time.monotonic() + 60
        now = datetime.now()
        if self.completed != self.interval(now):
            self.worker = threading.Thread(target=self._run, args=(now,), name="daily-backup")
            self.worker.start()

    def close(self):
        if self.worker is not None:
            self.worker.join()

    def _run(self, now):
        path = self.backups.path
        try:
            with closing(sqlite3.connect(path.as_uri() + "?mode=rw", uri=True)) as db:
                db.execute("PRAGMA foreign_keys=ON")
                worker = Backups(db, path)
                if worker.expected != self.backups.expected:
                    raise ValueError("백업 대상의 DB 구조가 변경되었습니다.")
                self.check(now, worker)
        except Exception as exc:
            self._failed(exc)

    def _failed(self, exc):
        self.error = (self.incidents.describe("scheduled-backup", exc)[1]["error"]
                      if self.incidents else str(exc))

    def check(self, now, backups=None):
        backups = backups or self.backups
        start = self.interval(now)
        if self.completed == start:
            return
        try:
            if not backups.db.execute(
                "SELECT 1 FROM account WHERE role='관리자' AND active=1 AND temporary=0 LIMIT 1"
            ).fetchone():
                return
            for item in backups.listing()["items"]:
                if (item["kind"] == "scheduled"
                        and start.strftime(STAMP) <= item["stamp"] <= now.strftime(STAMP)):
                    try:
                        backups.preview(item["name"])
                    except (ValueError, sqlite3.DatabaseError):
                        continue
                    break
            else:
                backups.create("scheduled", now, actor="시스템")
        except (OSError, ValueError, sqlite3.Error) as exc:
            self._failed(exc)
            return
        self.completed = start
        self.error = None


def recover_as(snapshot, destination):
    from backend.admin.accounts import Accounts
    from backend.database.store import connect

    with closing(connect(":memory:")) as template:
        Accounts(template)
        expected = schema(template)
    with verified(snapshot, expected) as (source, summary):
        # Never overwrite an existing file, even if recovery is interrupted.
        fd = os.open(destination, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(fd)
        try:
            with closing(sqlite3.connect(destination)) as target:
                copy_db(source, target)
                inspect(target, expected)
        except Exception:
            destination.unlink(missing_ok=True)
            raise
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="검증된 DeepFlow 백업을 새 DB 파일로 복원합니다.")
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    print(recover_as(args.snapshot, args.destination))
