import unittest

from accounts import Accounts
from daily_records import DraftConflict
from store import connect


class WorkspaceDrafts(unittest.TestCase):
    def setUp(self):
        self.db = connect(":memory:")
        self.addCleanup(self.db.close)
        self.auth = Accounts(self.db)
        self.auth.manage(None, dict(action="setup", login="root", name="관리", password="temporary-test"))
        self.user = dict(id=1, area="*", role="관리자", name="관리")
        self.auth.write(self.user, "kpis", dict(no="1", title="KPI", area="A"))
        self.auth.write(self.user, "kpi-tasks", dict(kpi_no="1", title="RF"))
        self.row = dict(id="a", d="2026-12-21", what="확인", taskId=1, t=-1)
        self.record = dict(draft_id="a", task_id=1, task="RF", work_date=self.row["d"], body="확인")

    def save(self, version, row):
        return self.auth.write(self.user, "workspace-draft", dict(id="a", version=version, row=row))

    def test_scope_and_delete(self):
        self.assertEqual(self.save(0, self.row)["version"], 1)
        for change in (dict(id=2), dict(area="A"), dict(role="조회자")):
            self.assertEqual(self.auth.drafts(dict(self.user, **change)), [])
        with self.assertRaises(PermissionError):
            self.auth.write(dict(self.user, role="조회자"), "workspace-draft", {})
        self.save(1, dict(self.row, what="수정"))
        with self.assertRaises(DraftConflict):
            self.save(1, None)
        self.assertEqual(self.auth.drafts(self.user)[0]["row"]["what"], "수정")
        self.save(2, None)
        self.assertEqual(self.auth.drafts(self.user), [])
        with self.assertRaises(DraftConflict):
            self.save(0, self.row)

    def test_publish_is_atomic_and_versioned(self):
        self.save(0, self.row)
        def publish(*rows):
            self.auth.write(self.user, "workspace-records", list(rows))
        for stale in (self.record, dict(self.record, draft_version=0)):
            with self.assertRaises(DraftConflict):
                publish(stale)
        current = dict(self.record, draft_version=1)
        with self.assertRaises(DraftConflict):
            publish(current, dict(current, draft_id="b"))
        self.assertEqual(len(self.auth.drafts(self.user)), 1)
        self.assertEqual(self.db.execute("SELECT count(*) FROM workspace_record").fetchone()[0], 0)
        publish(current)
        publish(current)
        self.assertEqual(self.auth.drafts(self.user), [])
        self.assertEqual(self.db.execute("SELECT count(*) FROM workspace_record").fetchone()[0], 1)
