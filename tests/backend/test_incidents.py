import errno
import sqlite3
import subprocess
import sys
import unittest
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import BadZipFile

from backend.admin.incidents import Incidents
from backend.admin.accounts import Accounts
from backend.database.store import connect


class IncidentTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "qa.sqlite3"
        self.errors = Incidents(self.path)

    def test_locked_database_recovers(self):
        with closing(sqlite3.connect(self.path)) as first, closing(sqlite3.connect(self.path, timeout=0)) as second:
            first.execute("BEGIN IMMEDIATE")
            with self.assertRaises(sqlite3.OperationalError) as caught:
                second.execute("BEGIN IMMEDIATE")
            status, body = self.errors.describe("workspace-draft", caught.exception)
            self.assertEqual((status, body["code"]), (503, "DB_BUSY"))
            first.rollback()
            second.execute("BEGIN IMMEDIATE")

    def test_process_exit_mid_publish_keeps_committed_draft(self):
        with closing(connect(self.path)) as db:
            auth = Accounts(db)
            auth.manage(None, dict(action="setup", login="bench", name="관리", password="temporary-test"))
            user = dict(id=1, name="관리", role="관리자", area="*")
            auth.write(user, "kpis", dict(no="1", area="A", title="점검"))
            auth.write(user, "kpi-tasks", dict(kpi_no="1", title="RF"))
            draft = dict(id="one", d="2026-12-21", what="before", taskId=1)
            auth.write(user, "workspace-draft", dict(id="one", version=0, row=draft))
        # Stop only the temporary child, after the insert but before COMMIT.
        child = """
import os, sys
from backend.admin.accounts import Accounts, PUBLIC
from backend.database.store import connect
db = connect(sys.argv[1])
auth = Accounts(db)
user = dict(db.execute('SELECT '+PUBLIC+' FROM account').fetchone())
db.create_function('stop_test_process', 0, lambda: os._exit(73))
db.execute('CREATE TEMP TRIGGER stop_test AFTER INSERT ON workspace_record BEGIN SELECT stop_test_process(); END')
auth.write(user,'workspace-records',[dict(draft_id='one', draft_version=1,
    task_id=1, task='RF', work_date='2026-12-21', body='before')])
"""
        result = subprocess.run([sys.executable, "-c", child, str(self.path)],
                                cwd=Path(__file__).resolve().parents[2], timeout=20)
        self.assertEqual(result.returncode, 73)
        with closing(connect(self.path)) as db:
            auth = Accounts(db)
            self.assertEqual(db.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(auth.drafts(user), [dict(row=draft, version=1)])
            self.assertEqual(db.execute("SELECT count(*) FROM workspace_record").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT status FROM task").fetchone()[0], "미착수")
            auth.write(user, "workspace-records", [dict(draft_id="one", draft_version=1,
                       task_id=1, task="RF", work_date=draft["d"], body=draft["what"])])
            self.assertEqual(db.execute("SELECT count(*) FROM workspace_record").fetchone()[0], 1)
            self.assertEqual(auth.drafts(user), [])

    def test_storage_failure_and_unexpected_error_are_redacted(self):
        for exc, status in ((OSError(errno.ENOSPC, "private-data"), 507),
                            (RuntimeError("private-data"), 500)):
            actual, body = self.errors.describe("workspace-records", exc)
            self.assertEqual(actual, status)
            self.assertNotIn("private-data", str(body))
            log = self.errors.path.read_text(encoding="utf8")
            self.assertIn(body["incident"], log)
            self.assertIn("workspace-records", log)
            self.assertNotIn("private-data", log)

    def test_bad_workbook_and_invalid_fields(self):
        status, body = self.errors.describe("upload", BadZipFile("private-data"))
        self.assertEqual(status, 400)
        self.assertIn("Excel", body["error"])
        self.assertEqual(self.errors.describe("save", ValueError("날짜를 확인하세요."))[1]["error"],
                         "날짜를 확인하세요.")

    def test_unwritable_log_does_not_mask_original_error(self):
        self.errors.path.mkdir()
        self.assertEqual(self.errors.describe("backups", OSError(errno.ENOSPC, "full"))[0], 507)
