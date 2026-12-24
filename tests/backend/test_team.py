from datetime import datetime
from tempfile import TemporaryDirectory
from pathlib import Path
from unittest import TestCase

from backend.admin.accounts import Accounts
from backend.database.store import connect
from backend.work.team import handle, inbox, snapshot


class TeamTest(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = connect(Path(temp.name) / "test.sqlite3")
        self.addCleanup(self.db.close)
        self.accounts = Accounts(self.db)
        self.accounts.manage(None, dict(action="setup", login="admin", name="관리", password="temporary-test"))
        self.admin = dict(id=1, role="관리자", name="관리", area="*", temporary=0)
        self.accounts.manage(self.admin, dict(action="create", login="lee", name="이", role="작성자",
                                              area="A", password="temporary-test"))
        self.writer = dict(id=2, role="작성자", name="이", area="A")
        self.accounts.write(self.admin, "kpis", dict(no="11", title="분석", area="A"))
        self.accounts.write(self.admin, "kpi-tasks", dict(kpi_no="11", title="측정"))

    def test_mention_scope_membership_and_read(self):
        def request(user, action="discussion", **data):
            return handle(action, self.db, self.accounts, user, dict(id=1, **data))
        with self.assertRaises(PermissionError):
            request(dict(self.writer, area="B"))
        with self.assertRaises(PermissionError):
            request(self.writer, body="비참여자")
        with self.assertRaises(ValueError):
            request(self.admin, body="언급", mention=2)
        with self.db:
            self.db.execute("INSERT INTO task_member VALUES(2,1)")
        request(self.admin, body="검토", mention=2)
        self.assertEqual(request(self.writer)["rows"][0]["mention"], "이")
        self.assertFalse(request(self.admin, "inbox", read=1)["mentions"])
        self.assertFalse(request(dict(self.writer, area="B"), "inbox")["mentions"])
        self.assertEqual(len(request(self.writer, "inbox")["mentions"]), 1)
        self.assertFalse(request(self.writer, "inbox", read=1)["mentions"])

    def test_local_schedule_and_catchup(self):
        def poll(day, clock, **data):
            with self.db:
                result = inbox(self.db, self.writer, data, datetime(2026, 1, day, clock))
            return [r["start"] for r in result["reports"]]
        self.assertEqual(poll(5, 8, hour=9), [])
        self.assertEqual(poll(5, 9), ["2025-12-29"])
        self.assertEqual(poll(5, 10), ["2025-12-29"])
        self.assertEqual(poll(14, 12), ["2026-01-05","2025-12-29"])
        poll(15, 8, hour=None)
        self.assertEqual(len(poll(23, 12)), 2)

    def test_monthly_completion_and_trash(self):
        with self.db:
            snapshot(self.db, datetime(2025,12,31))
            self.db.execute("UPDATE task SET status='완료'")
            snapshot(self.db, datetime(2026,1,1))
            self.db.execute("INSERT INTO work_profile(kind,ref,deleted) VALUES('task','1',1)")
            snapshot(self.db, datetime(2026,2,1))
        self.assertEqual([tuple(r) for r in self.db.execute(
            "SELECT month,done,total FROM monthly_progress ORDER BY month")],
            [("2025-12",0,1), ("2026-01",1,1), ("2026-02",0,0)])
