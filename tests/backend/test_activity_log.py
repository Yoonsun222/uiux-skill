import json
import tempfile
import unittest
from pathlib import Path

from backend.admin.accounts import Accounts
from backend.admin.backups import Backups
from backend.database.store import connect
from backend.admin.activity_log import activity_page, ensure_log, record_event


class ActivityTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "events.sqlite3"
        self.db = connect(self.path)
        self.addCleanup(self.db.close)
        self.accounts = Accounts(self.db)
        self.accounts.manage(None, dict(action="setup", login="root", name="관리", password="temporary-test"))
        self.admin = dict(id=1, role="관리자", area="*", name="관리", temporary=0)

    def events(self, **filters):
        return activity_page(self.db, self.admin, filters)["rows"]

    def test_permissions_filters_and_redaction(self):
        with self.assertRaises(PermissionError):
            activity_page(self.db, dict(self.admin, role="작성자"), {})
        self.accounts.manage(self.admin, dict(action="create", login="lee", name="담당",
                              role="작성자", area="A", password="temporary-test"))
        update = dict(action="update", id=2, role="조회자", area="A", active=True)
        with self.assertRaises(PermissionError):
            self.accounts.manage(self.admin, dict(update, tasks=[999]))
        self.accounts.manage(self.admin, dict(update, tasks=[], password="temporary-next"))
        events = self.events(kind="계정", actor="관리", q="담당")
        self.assertEqual(len(events), 2)
        self.assertEqual(events[0]["changes"]["역할"], ["작성자", "조회자"])
        self.assertNotIn("temporary-", json.dumps(events))
        self.assertEqual(self.events(end="2000-01-01"), [])

    def test_publication_retry_and_edit(self):
        write = lambda action,data: self.accounts.write(self.admin, action, data)
        write("kpis", dict(no="1", area="A", title="분석"))
        write("kpi-tasks", dict(kpi_no="1", title="RF"))
        write("workspace-draft", dict(id="d", version=0, row=dict(id="d", d="2026-12-21", what="secret")))
        self.assertNotIn("secret", json.dumps(self.events()))
        row = dict(draft_id="d", draft_version=1, task_id=1, work_date="2026-12-21", task="RF", body="초기")
        write("workspace-records", [row])
        write("workspace-records", [row])
        write("workspace-revise", dict(id=1, version=1, body="정정", result="", reason="확인"))
        events = self.events(kind="Daily")
        self.assertEqual(len(events), 2)
        self.assertEqual(events[0]["changes"]["수행 내용"], ["초기","정정"])
        self.assertEqual(events[0]["reason"],"확인")

    def test_restore_legacy_and_safety_copy(self):
        self.db.execute("DROP TABLE activity_log")
        old = Backups(self.db, self.path).create()["name"]
        self.db.close()
        self.db = connect(self.path)
        self.addCleanup(self.db.close)
        current = Backups(self.db, self.path)
        current.create(actor="관리")
        safety = current.restore(old, actor="관리")["safety"]
        event = self.events(kind="백업")[0]
        self.assertEqual(event["action"], "DB 복구")
        self.assertIn(old, event["target"])
        self.assertIn(safety, event["reason"])
        current.restore(safety, actor="관리")
        self.assertTrue(any(e["action"]=="수동 백업" for e in self.events()))

    def test_legacy_migration_and_stable_pages(self):
        with self.db:
            self.db.execute("DROP TABLE activity_log")
            self.db.execute("""INSERT INTO audit(action,reviewer,reason)
                              VALUES('보류','검토자','원본 필요')""")
            ensure_log(self.db)
            ensure_log(self.db)
            for i in range(30):
                record_event(self.db, "Excel", "검토자", "가져오기", str(i))
        result = activity_page(self.db,self.admin,dict(kind="Excel"))
        self.assertEqual((result["total"],result["pages"],len(result["rows"])), (31,2,30))
        old, = self.events(kind="Excel",page=2)
        self.assertEqual((old["actor"],old["reason"]),("검토자","원본 필요"))

    def test_failed_operation_rolls_back_timeline(self):
        count = len(self.events())
        with self.assertRaises(RuntimeError), self.db:
            record_event(self.db,"업무","관리","업무 등록","취소")
            raise RuntimeError("rollback")
        self.assertEqual(len(self.events()), count)
