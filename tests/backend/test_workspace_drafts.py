import unittest

from backend.admin.accounts import Accounts
from backend.daily.daily_records import DraftConflict
from backend.database.store import connect, workspace_history, workspace_record_versions


class WorkspaceDrafts(unittest.TestCase):
    def setUp(self):
        self.db = connect(":memory:")
        self.addCleanup(self.db.close)
        self.auth = Accounts(self.db)
        self.auth.manage(None, dict(action="setup", login="root", name="관리", password="temporary-test"))
        self.user = dict(id=1, area="*", role="관리자", name="관리", temporary=0)
        self.auth.write(self.user, "kpis", dict(no="1", title="KPI", area="A"))
        self.auth.write(self.user, "kpi-tasks", dict(kpi_no="1", title="RF"))
        self.row = dict(id="a", d="2026-12-21", what="확인", taskId=1, t=-1)
        self.record = dict(draft_id="a", task_id=1, task="RF", work_date=self.row["d"], body="확인")

    def save(self, version, row):
        return self.auth.write(self.user, "workspace-draft", dict(id="a", version=version, row=row))

    def test_retry_after_lost_acknowledgement(self):
        for version, row in enumerate((self.row, dict(self.row, what="편집"), None)):
            saved = self.save(version, row)
            self.assertEqual(self.save(version, row), saved)
            with self.assertRaises(DraftConflict):
                self.save(version, dict(self.row, what="다른 내용"))
        self.assertEqual(self.auth.drafts(self.user), [])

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

    def test_publish_requires_integer_version(self):
        self.save(0, self.row)
        for version in (True, "1", 1.0, 2**63):
            with self.subTest(version=version), self.assertRaises(DraftConflict):
                self.auth.write(self.user, "workspace-records", [dict(self.record, draft_version=version)])
        self.assertEqual(self.auth.drafts(self.user), [dict(row=self.row, version=1)])

    def test_delete_retry_does_not_allow_stale_publication(self):
        self.save(0, self.row)
        self.save(1, None)
        self.assertEqual(self.save(1, None), dict(version=2))
        with self.assertRaises(DraftConflict):
            self.auth.write(self.user, "workspace-records", [dict(self.record, draft_version=1)])
        self.assertEqual(workspace_history(self.db), [])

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

    def test_other_participant_cannot_change_or_publish_private_draft(self):
        self.save(0, self.row)
        self.auth.manage(self.user, dict(action="create", login="member", name="담당", role="작성자",
                                         area="A", password="temporary-test"))
        self.auth.manage(self.user, dict(action="update", id=2, role="작성자", area="A",
                                         active=True, tasks=[1]))
        member = dict(id=2, name="담당", role="작성자", area="A", temporary=1)
        self.auth.manage(member, dict(action="password", current="temporary-test", password="changed-for-test"))
        sid = self.auth.login(dict(login="member", password="changed-for-test"))
        member = self.auth.session({"Cookie": self.auth.cookie + "=" + sid})[1]
        self.assertEqual(self.auth.members(member), {1})
        for row in (None, dict(self.row, what="변경")):
            with self.assertRaises(DraftConflict):
                self.auth.write(member, "workspace-draft", dict(id="a", version=1, row=row))
        with self.assertRaises(DraftConflict):
            self.auth.write(member, "workspace-records", [dict(self.record, draft_version=1)])
        self.assertEqual(self.auth.drafts(self.user), [dict(row=self.row, version=1)])
        self.assertEqual(self.db.execute("SELECT count(*) FROM workspace_record").fetchone()[0], 0)

    def test_stale_revision_keeps_current_text_and_audit_history(self):
        self.save(0, self.row)
        self.auth.write(self.user, "workspace-records", [dict(self.record, draft_version=1)])
        edit = dict(id=1, version=1, body="정정", result="확정", reason="원본 대조")
        self.auth.write(self.user, "workspace-revise", edit)
        with self.assertRaisesRegex(ValueError, "다른 화면"):
            self.auth.write(self.user, "workspace-revise", dict(edit, body="이전 탭"))
        row, = workspace_history(self.db)
        history, = workspace_record_versions(self.db, 1)
        self.assertEqual((row["version"], row["body"]), (2, "정정"))
        self.assertEqual((history["editor"], history["reason"], history["previous"]["body"]),
                         ("관리", "원본 대조", "확인"))
