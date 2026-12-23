import unittest
from unittest.mock import patch

from backend.admin.accounts import Accounts, PUBLIC
from backend.database.store import (connect, list_workspace_tasks, workspace_history,
                   workspace_record_versions, add_kpi_task)


class AccountTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = connect(":memory:")
        cls.addClassCleanup(cls.db.close)
        cls.auth = Accounts(cls.db)
        cls.password = "temporary-test-password"
        cls.auth.manage(None, dict(action="setup", login="root", name="관리",
                                   password=cls.password))
        cls.admin = dict(cls.db.execute(f"SELECT {PUBLIC} FROM account").fetchone())
        for no in ("1", "2"):
            cls.auth.write(cls.admin, "kpis", dict(no=no, title="KPI", area="R"+no))
            add_kpi_task(cls.db, dict(kpi_no=no, title="기존 업무"))
        cls.writer = dict(id=2, name="나", role="작성자", area="R1", temporary=0)

    def test_first_admin_only_once(self):
        with self.assertRaises(PermissionError):
            self.auth.manage(None, dict(action="setup"))

    def test_expiry_removes_the_session(self):
        sid = self.auth.login(dict(login="root", password=self.password))
        headers = {"Cookie": self.auth.cookie + "=" + sid}
        expiry = self.auth.sessions[sid][1]
        with patch("backend.admin.accounts.time.monotonic", return_value=expiry):
            self.assertEqual(self.auth.session(headers), (sid, None, ""))
        self.assertNotIn(sid, self.auth.sessions)

    def test_invalid_membership_rolls_back_account_change(self):
        self.auth.manage(self.admin, dict(action="create", login="team", name="담당", area="R1",
                                          role="작성자", password=self.password))
        sid = self.auth.login(dict(login="team", password=self.password))
        headers = {"Cookie": self.auth.cookie + "=" + sid}
        user = self.auth.session(headers)[1]
        update = dict(action="update", id=user["id"], role="조회자", area="R2", active=True)
        with self.assertRaises(PermissionError):
            self.auth.manage(self.admin, dict(update, tasks=[2, 1]))
        self.assertEqual(self.auth.session(headers)[1], user)
        self.assertEqual(self.auth.members(user), set())
        self.auth.manage(self.admin, dict(update, tasks=[2]))
        self.assertIsNone(self.auth.session(headers)[1])

    def test_account_update_requires_boolean_state_and_valid_target(self):
        update = dict(action="update", id=self.admin["id"], area="*", role="관리자", tasks=[])
        for fields in (dict(active="false"), dict(active=True, id=99999), dict(active=True, tasks=[True])):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                self.auth.manage(self.admin, dict(update, **fields))

    def test_area_and_nonparticipant(self):
        rows = self.auth.scope(self.writer, list_workspace_tasks(self.db), "workspace-tasks")
        self.assertEqual({r["area"] for r in rows}, {"R1"})
        with self.assertRaises(PermissionError):
            self.auth.visible(self.writer, "task", 2)
        for user in (self.admin, self.writer):
            with self.assertRaises(PermissionError):
                self.auth.write(user, "task-management", dict(id=1,status="진행 중"))

    def test_participant_and_audit(self):
        task = self.auth.write(self.admin, "kpi-tasks", dict(kpi_no="1",title="신규"))
        data = dict(task_id=task["id"],draft_id="one",work_date="2026-01-02",
                    author="다른 사용자",task="신규",body="원본")
        with self.assertRaises(PermissionError):
            self.auth.write(dict(self.admin,role="조회자"),"workspace-records",[data])
        self.auth.write(self.admin, "workspace-records", [data])
        row, = workspace_history(self.db)
        self.assertEqual(row["author"], "관리")
        record_id = -row["activity_id"]
        self.auth.write(self.admin, "workspace-revise", dict(
            id=record_id, version=1, body="수정",result="",reason="오타",editor="다른 사용자"))
        self.assertEqual(workspace_record_versions(self.db,record_id)[0]["editor"],"관리")

    def test_account_lifecycle(self):
        self.auth.manage(self.admin, dict(action="create",login="lee",name="나",area="R1",
                                          role="작성자",password=self.password))
        def login(password):
            sid = self.auth.login(dict(login="lee",password=password))
            return {"Cookie": self.auth.cookie + "=" + sid}
        headers = login(self.password)
        user = self.auth.session(headers)[1]
        self.assertTrue(user["temporary"])
        new = self.password+"!"
        self.auth.manage(user,dict(action="password",current=self.password,password=new))
        self.assertIsNone(self.auth.session(headers)[1])
        headers = login(new)
        self.assertFalse(self.auth.session(headers)[1]["temporary"])
        self.auth.manage(self.admin,dict(action="update",id=user["id"],role="작성자",
                                         area="R1",tasks=[],active=False))
        self.assertIsNone(self.auth.session(headers)[1])
        with self.assertRaises(ValueError):
            login(new)
