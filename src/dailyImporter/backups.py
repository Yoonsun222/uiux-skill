"""Verified online SQLite snapshots and recovery to a separate file."""
import argparse
import hashlib
import os
import re
import secrets
import sqlite3
import time
from contextlib import closing, contextmanager
from datetime import datetime
from pathlib import Path

NAME = re.compile(r"(manual|safety)-(\d{8}-\d{6}-\d{6})-([a-f0-9]{64})\.sqlite3")


def checksum(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def schema(db):
    return [tuple(row) for row in db.execute(
        "SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name")]


def inspect(db, expected):
    if schema(db) != expected:
        raise ValueError("현재 DeepFlow DB와 구조가 다른 백업입니다.")
    if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
        raise ValueError("DB 무결성 검사에 실패했습니다.")
    if db.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("연결이 끊긴 데이터가 있습니다.")
    admins = [r[0] for r in db.execute(
        "SELECT login FROM account WHERE active=1 AND role='관리자' AND temporary=0 ORDER BY login")]
    if not admins:
        raise ValueError("로그인 가능한 관리자가 없는 백업입니다.")
    counts = {table: db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
              for table in ("kpi", "task", "workspace_record", "activity", "batch", "account")}
    return dict(counts=counts, admins=admins)


def copy_db(source, target):
    deadline = time.monotonic() + 10

    def progress(status, remaining, total):
        if status in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED) and time.monotonic() > deadline:
            raise ValueError("DB가 사용 중입니다. 다른 실행 창을 닫고 다시 시도하세요.")

    source.backup(target, progress=progress)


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
        legacy = [[entry for entry in expected if entry[1] not in missing]
                  for missing in ({"workspace_draft"}, {"workspace_draft", "task_favorite"})]
        if prior != expected and prior in legacy:
            # Upgrade only the known previous schema, never the original snapshot.
            from accounts import FAVORITE_SCHEMA, DRAFT_SCHEMA
            inspect(source, prior)
            with closing(sqlite3.connect("")) as upgraded:
                copy_db(source, upgraded)
                upgraded.execute(FAVORITE_SCHEMA)
                upgraded.execute(DRAFT_SCHEMA)
                yield upgraded, inspect(upgraded, expected)
        else:
            yield source, inspect(source, expected)


class Backups:
    def __init__(self, db, path):
        self.db = db
        path = Path(path).resolve()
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

    def create(self, kind="manual"):
        self.folder.mkdir(mode=0o700, exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
        tmp = self.folder / (secrets.token_hex(16) + ".partial")
        try:
            with closing(sqlite3.connect(tmp)) as target:
                copy_db(self.db, target)
                summary = inspect(target, self.expected)
            name = f"{kind}-{stamp}-{checksum(tmp)}.sqlite3"
            tmp.rename(self.folder / name)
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

    def restore(self, name):
        with self.open(name) as (source, summary):
            safety = self.create("safety")
            # The destination is updated by SQLite in one write transaction.
            copy_db(source, self.db)
            return dict(safety=safety["name"], **summary)


def recover_as(snapshot, destination):
    from accounts import Accounts
    from store import connect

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
