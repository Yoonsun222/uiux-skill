import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch
from threading import Event
from backend.daily.history_query import HistorySearch

from backend.admin.accounts import Accounts
from backend.admin.backups import Backups, BackupSchedule, checksum, recover_as
from backend.database.store import connect, workspace_history, workspace_record_versions


class BackupTest(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.path = Path(root.name) / "test.sqlite3"
        self.db = connect(self.path)
        self.addCleanup(self.db.close)
        accounts = Accounts(self.db)
        accounts.manage(None, dict(action="setup", login="manager", name="테스트", password="backup-test-123"))
        user = dict(role="관리자", name="테스트", id=1, area="*")
        accounts.write(user, "kpis", dict(no="1", title="원래 KPI", area="A"))
        task = accounts.write(user, "kpi-tasks", dict(kpi_no="1", title="검증"))
        accounts.write(user, "workspace-records", [dict(draft_id="row1", task_id=task["id"],
                       task="검증", work_date="2026-12-01", body="초기")])
        accounts.write(user, "workspace-revise", dict(id=1, version=1, body="정정", result="", reason="수정"))
        with self.db:
            self.db.execute("INSERT INTO batch(filename,daily,ledger) VALUES(?,?,?)",
                            ("test.xlsx", b"daily-original", b"ledger-original"))
        self.backups = Backups(self.db, self.path)
        self.name = self.backups.create()["name"]
        self.snapshot = self.backups.folder / self.name
        with self.db:
            self.db.execute("UPDATE kpi SET title='변경'")

    def title(self):
        return self.db.execute("SELECT title FROM kpi").fetchone()[0]

    def test_poll_keeps_serving_requests_and_only_starts_one_worker(self):
        from backend.admin.backups import inspect
        started, release = Event(), Event()
        schedule = BackupSchedule(self.backups, 9)

        def pause_verification(db, expected):
            started.set()
            if not release.wait(5):
                raise RuntimeError("verification timeout")
            return inspect(db, expected)

        with patch("backend.admin.backups.inspect", side_effect=pause_verification):
            schedule.poll()
            try:
                self.assertTrue(started.wait(5))
                worker = schedule.worker
                schedule.next_poll = 0
                schedule.poll()
                self.assertIs(schedule.worker, worker)
                self.assertTrue(schedule.running)
                self.assertEqual(len(workspace_history(self.db)), 1)
                with self.db:
                    self.db.execute("UPDATE kpi SET title='동시 변경'")
            finally:
                release.set()
                schedule.close()
        self.assertIsNone(schedule.error)
        self.assertFalse(schedule.running)
        self.assertEqual(self.title(), "동시 변경")
        scheduled, = [r for r in self.backups.listing()["items"] if r["kind"] == "scheduled"]
        self.assertEqual(self.backups.preview(scheduled["name"])["counts"]["workspace_record"], 1)

    def test_failed_worker_retries_on_next_poll(self):
        schedule = BackupSchedule(self.backups, 9)
        with patch.object(Backups, "create", side_effect=OSError("disk full")):
            schedule.poll()
            schedule.close()
        self.assertIn("disk full", schedule.error)
        self.assertIsNone(schedule.completed)
        schedule.next_poll = 0
        schedule.poll()
        schedule.close()
        self.assertIsNone(schedule.error)
        self.assertIsNotNone(schedule.completed)

    def test_search_invalidated_by_other_connection(self):
        search = HistorySearch(self.db)
        self.assertEqual(search.page("*", {"q":"정정"})["total"], 1)
        with closing(sqlite3.connect(self.path)) as other, other:
            other.execute("UPDATE workspace_record SET payload=json_set(payload,'$.body','새내용')")
        self.assertEqual(search.page("*", {"q":"정정"})["total"], 0)

    def test_backup_before_profiles_is_upgraded_on_a_copy(self):
        with self.db:
            self.db.execute("DROP TABLE work_profile")
        old = Backups(self.db,self.path)
        name = old.create()["name"]
        self.assertEqual(self.backups.preview(name)["counts"]["workspace_record"],1)
        with closing(sqlite3.connect(old.folder/name)) as original:
            self.assertIsNone(original.execute("SELECT name FROM sqlite_master WHERE name='work_profile'").fetchone())

    def test_daily_schedule_restart_and_catch_up(self):
        now = datetime(2026, 12, 21, 18)
        schedule = BackupSchedule(self.backups, 18)
        schedule.check(now)
        scheduled = self.backups.listing()["items"]
        name, = [item["name"] for item in scheduled if item["kind"] == "scheduled"]
        self.assertEqual(self.backups.preview(name)["counts"]["account"], 1)
        restarted = BackupSchedule(self.backups, 18)
        restarted.check(now + timedelta(hours=23))
        self.assertEqual(self.backups.listing()["items"], scheduled)
        restarted.check(now + timedelta(days=1))
        restarted.check(now + timedelta(days=5, hours=-1))
        self.assertEqual(len(self.backups.listing()["items"]), 4)
        self.backups.restore(name)
        self.assertEqual(self.title(), "변경")
        self.assertTrue(self.snapshot.exists())

    def test_restart_replaces_a_damaged_scheduled_copy_without_deleting_it(self):
        now = datetime(2026, 12, 21, 18)
        first = self.backups.create("scheduled", now)["name"]
        with (self.backups.folder / first).open("ab") as stream:
            stream.write(b"broken")
        BackupSchedule(self.backups, 18).check(now + timedelta(minutes=1))
        copies = [item["name"] for item in self.backups.listing()["items"] if item["kind"] == "scheduled"]
        self.assertEqual(len(copies), 2)
        self.assertIn(first, copies)
        self.backups.preview(copies[0])

    def test_schedule_waits_for_setup_and_retries_after_failure(self):
        schedule = BackupSchedule(self.backups, 9)
        now = datetime(2026, 12, 21, 9)
        with self.db:
            self.db.execute("UPDATE account SET active=0")
        schedule.check(now)
        self.assertIsNone(schedule.error)
        with self.db:
            self.db.execute("UPDATE account SET active=1")
        with patch.object(self.backups, "create", side_effect=OSError("disk full")):
            schedule.check(now)
        self.assertIn("disk full", schedule.error)
        self.assertEqual(len(self.backups.listing()["items"]), 1)
        schedule.check(now + timedelta(minutes=1))
        self.assertIsNone(schedule.error)
        self.assertEqual(len(self.backups.listing()["items"]), 2)

    def test_restore_and_undo(self):
        self.assertEqual(self.backups.preview(self.name)["counts"]["workspace_record"], 1)
        safety = self.backups.restore(self.name)["safety"]
        self.assertEqual(self.title(), "원래 KPI")
        self.assertEqual(self.backups.listing()["items"][0]["kind"], "safety")
        self.backups.restore(safety)
        self.assertEqual(self.title(), "변경")

    def test_offline_copy_and_reopen(self):
        path = self.path.with_name("recovered.sqlite3")
        recover_as(self.snapshot, path)
        with self.assertRaises(FileExistsError):
            recover_as(self.snapshot, path)
        with closing(connect(path)) as db:
            Accounts(db)
            self.assertEqual(workspace_history(db)[0]["body"], "정정")
            self.assertEqual(workspace_record_versions(db, 1)[0]["previous"]["body"], "초기")
            self.assertEqual(tuple(db.execute("SELECT daily,ledger FROM batch").fetchone()),
                             (b"daily-original", b"ledger-original"))
            self.assertEqual(tuple(db.execute("SELECT * FROM task_member").fetchone()), (1, 1))

    def test_damage_and_path_rejected(self):
        with self.assertRaises(ValueError):
            self.backups.restore("../" + self.name)
        with self.snapshot.open("ab") as f:
            f.write(b"damaged")
        with self.assertRaises(ValueError):
            self.backups.restore(self.name)
        self.assertEqual(self.title(), "변경")

    def test_failed_safety_backup_stops_restore(self):
        with patch.object(self.backups, "create", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                self.backups.restore(self.name)
        self.assertEqual(self.title(), "변경")

    def test_unreadable_record_payloads_are_not_accepted_for_restore(self):
        for sql in ("UPDATE workspace_record SET payload='{'",
                    "UPDATE workspace_record_history SET previous_payload='[]'",
                    "UPDATE batch SET warnings='{}'",
                    "INSERT INTO workspace_draft VALUES('a',1,'*',1,'{}')"):
            with self.subTest(sql=sql):
                file = self.backups.folder / self.backups.create()["name"]
                with closing(sqlite3.connect(file)) as db:
                    db.execute(sql)
                    db.commit()
                renamed = file.with_name(file.name[:-72] + checksum(file) + ".sqlite3")
                file.rename(renamed)
                with self.assertRaisesRegex(ValueError, "데이터 형식"):
                    self.backups.preview(renamed.name)
                with self.assertRaises(ValueError):
                    self.backups.restore(renamed.name)
                self.assertEqual(workspace_history(self.db)[0]["body"], "정정")
                self.assertEqual(self.db.execute("PRAGMA integrity_check").fetchone()[0], "ok")

    def test_invalid_database_rejected_even_if_checksum_matches(self):
        for sql in ["UPDATE account SET active=0", "DELETE FROM task", "DROP TABLE audit"]:
            with self.subTest(sql=sql):
                file = self.backups.folder / self.backups.create()["name"]
                with closing(sqlite3.connect(file)) as db:
                    db.execute("PRAGMA foreign_keys=OFF")
                    db.execute(sql)
                    db.commit()
                renamed = file.with_name(file.name[:-72] + checksum(file) + ".sqlite3")
                file.rename(renamed)
                with self.assertRaises(ValueError):
                    self.backups.restore(renamed.name)
                self.assertEqual(self.title(), "변경")
