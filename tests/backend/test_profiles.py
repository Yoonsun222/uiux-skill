import unittest

from backend.admin.accounts import Accounts
from backend.database.store import connect, list_kpis, list_workspace_tasks, workspace_history


class ProfileTests(unittest.TestCase):
    def setUp(self):
        self.db = connect(":memory:")
        self.addCleanup(self.db.close)
        self.accounts = Accounts(self.db)
        self.accounts.manage(None, dict(action="setup", name="관리", login="admin", password="a-test-password"))
        self.admin = dict(id=1, name="관리", role="관리자", area="*")
        self.write("kpis", no="01", area="R", title="RF", defaults={"호기":"E1","설비명":"ETCH"})
        self.task = self.write("kpi-tasks", kpi_no="01", title="전압", defaults={"호기":"E2"})["id"]

    def write(self, endpoint, **values):
        return self.accounts.write(self.admin, endpoint, values)

    def visibility(self, kind, deleted):
        return self.write("work-visibility", kind=kind, ref="01" if kind=="kpi" else self.task, deleted=deleted)

    def test_live_fallback_and_inherited_overrides(self):
        self.write("kpi-management",action="edit",no="01",title="RF",defaults={"호기":"E3","PM":"P1"})
        self.assertEqual(list_kpis(self.db)[0]["tasks"][0]["effective"], {"호기":"E2","PM":"P1"})
        self.write("task-management",id=self.task,status="진행 중",defaults={})
        self.assertEqual(list_workspace_tasks(self.db)[0]["effective"], {"호기":"E3","PM":"P1"})
        with self.assertRaises(ValueError):
            self.write("kpi-tasks",kpi_no="01",title="오류",defaults={"기타":"X"})
        self.assertEqual(len(list_workspace_tasks(self.db)),1)

    def test_parent_and_individual_trash_are_independent(self):
        record = dict(task_id=self.task, task="전압", work_date="2026-12-20", body="측정",draft_id="first")
        self.accounts.write(self.admin,"workspace-records",[record])
        self.visibility("kpi",True)
        self.assertFalse(list_kpis(self.db))
        self.assertFalse(list_workspace_tasks(self.db))
        with self.assertRaises(ValueError):
            self.accounts.write(self.admin,"workspace-records",[dict(record,draft_id="second")])
        with self.assertRaises(ValueError):
            self.write("kpi-tasks",kpi_no="01",title="새 업무")
        self.assertEqual(len(workspace_history(self.db)),1)
        self.visibility("kpi",False)
        self.visibility("task",True)
        self.visibility("kpi",True)
        self.visibility("kpi",False)
        self.assertFalse(list_kpis(self.db)[0]["tasks"])
        self.visibility("task",False)
        self.assertEqual(list_workspace_tasks(self.db)[0]["effective"]["호기"],"E2")

    def test_delete_permissions(self):
        for role,area in [("조회자","R"),("작성자","R"),("관리자","X")]:
            user=dict(id=99,name="다른 사람",role=role,area=area)
            for kind,ref in [("kpi","01"),("task",self.task)]:
                with self.assertRaises(PermissionError):
                    self.accounts.write(user,"work-visibility",dict(kind=kind,ref=ref,deleted=True))
        self.assertEqual(len(list_workspace_tasks(self.db)),1)

    def test_schedule_validation_and_preservation(self):
        args = dict(id=self.task,status="진행 중")
        for start,end in [("2026-12-05","2026-12-04"),("2026-02-30","")]:
            with self.assertRaises(ValueError):
                self.write("task-management",**args,start_on=start,expected_end_on=end)
        self.assertEqual(list_workspace_tasks(self.db)[0]["status"],"미착수")
        self.write("task-management",**args,start_on="2026-12-05",expected_end_on="2026-12-05")
        self.write("task-management",**args,next_plan="다음")
        self.assertEqual(list_kpis(self.db)[0]["tasks"][0]["start_on"],"2026-12-05")
        self.write("task-management",**args,start_on="")
        row = list_workspace_tasks(self.db)[0]
        self.assertEqual((row["start_on"],row["expected_end_on"]),("","2026-12-05"))
