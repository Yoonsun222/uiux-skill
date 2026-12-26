from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from backend.admin.accounts import Accounts, PUBLIC
from backend.admin.backups import Backups
from backend.daily.workspace_drafts import DraftConflict
from backend.database.connection import connect
from backend.work.insights import handle


class InsightsTest(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "team.sqlite3"
        self.db = connect(self.path)
        self.addCleanup(self.db.close)
        self.accounts = Accounts(self.db)
        self.accounts.manage(None,dict(action="setup",name="관리",login="root",password="temporary-test"))
        self.admin = self.user(1)
        self.accounts.manage(self.admin,dict(action="create",name="담당",login="writer",
            role="작성자",area="A",password="temporary-test"))
        self.writer = self.user(2)
        for no,area in (("11","A"),("12","B")):
            self.accounts.write(self.admin,"kpis",dict(no=no,title=area,area=area))
            self.accounts.write(self.admin,"kpi-tasks",dict(kpi_no=no,title="측정",assignee="담당"))
        self.accounts.write(self.admin,"workspace-records",[
            dict(task_id=i,task="측정",draft_id="draft-"+str(i),body="기록",work_date="2024-02-29")
            for i in (1,2)])
        self.case = dict(title="원인 분석",cause="편차",solution="재측정",tags="RF",version=0,source=-1,source_version=1)

    def user(self, uid):
        return dict(self.db.execute(f"SELECT {PUBLIC} FROM account WHERE id=?", (uid,)).fetchone())

    def call(self, user, action, **data):
        return handle(action,self.db,self.accounts,user,data)

    def grant(self, dashboard):
        self.accounts.manage(self.admin,dict(action="update",id=2,active=True,tasks=[1],
                                             role="작성자",area="A",dashboard=dashboard))
        self.writer=self.user(2)

    def test_dashboard_is_explicit_and_scoped(self):
        with self.assertRaises(PermissionError):
            self.call(self.writer,"leader-summary",dashboard=True)
        self.grant(True)
        summary=self.call(self.writer,"leader-summary")
        self.assertEqual([r["area"] for r in summary["tasks"]],["A"])
        self.assertEqual([r["no"] for r in summary["kpis"]],["11"])
        with self.assertRaises(PermissionError):
            self.call(self.writer,"leader-summary",area="B")
        with self.assertRaises(PermissionError):
            self.accounts.directory(self.writer)
        self.grant(False)
        with self.assertRaises(PermissionError):
            self.call(self.writer,"leader-summary")

    def test_month_boundaries_and_permissions(self):
        self.assertEqual(self.call(self.writer,"calendar-month",month="2024-03")["records"],[])
        self.assertEqual([r["source"] for r in self.call(self.writer,"calendar-month",month="2024-02")["records"]],[-1])
        with self.assertRaises(PermissionError):
            self.call(self.writer,"calendar-month",month="2024-02",area="*")
        with self.assertRaises(PermissionError):
            self.call(self.writer,"knowledge-source",source=-2)

    def test_shared_case_edits_and_restore(self):
        with self.assertRaises(PermissionError):
            self.call(self.writer,"knowledge-save",**self.case)
        self.grant(True)
        self.call(self.writer,"knowledge-save",**self.case)
        self.call(self.admin,"knowledge-save",**dict(self.case,source=-2))
        with self.assertRaises(DraftConflict):
            self.call(self.writer,"knowledge-save",**self.case)
        with self.assertRaises(PermissionError):
            self.call(dict(self.writer,role="조회자"),"knowledge-save",**dict(self.case,version=1))
        case,=self.call(self.writer,"knowledge-list")
        self.assertTrue(case["editable"])
        backups=Backups(self.db,self.path)
        backup=backups.create()["name"]
        self.call(self.writer,"knowledge-save",**dict(self.case,version=1,solution="수정"))
        self.assertEqual(self.call(self.writer,"knowledge-list")[0]["solution"],"수정")
        backups.restore(backup)
        self.assertEqual(self.call(self.writer,"knowledge-list")[0]["solution"],"재측정")
        self.assertTrue(self.user(2)["dashboard"])
