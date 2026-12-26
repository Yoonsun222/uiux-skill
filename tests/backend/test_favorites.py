import sqlite3
import unittest
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from backend.admin.accounts import Accounts
from backend.admin.backups import Backups, recover_as
from backend.database.store import connect, list_workspace_tasks


class FavoriteTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "workspace.sqlite3"
        self.db = connect(self.path)
        self.addCleanup(self.db.close)
        self.accounts = Accounts(self.db)
        self.accounts.manage(None, dict(action="setup", login="admin", name="관리", password="temporary-test"))
        self.admin = dict(id=1, role="관리자", name="관리", area="*", temporary=0)
        self.accounts.manage(self.admin, dict(action="create", login="lee", name="이", role="조회자",
                                              area="A", password="temporary-test"))
        self.viewer = dict(id=2, role="조회자", name="이", area="A")
        for no, area in (("1", "A"), ("2", "B")):
            self.accounts.write(self.admin, "kpis", dict(area=area, no=no, title=area))
            self.accounts.write(self.admin, "kpi-tasks", dict(kpi_no=no, title="측정"))

    def rows(self, user):
        return self.accounts.scope(user, list_workspace_tasks(self.db), "workspace-tasks")

    def test_personal_favorites_respect_scope_and_survive_reopen(self):
        for _ in range(2):
            self.accounts.write(self.viewer, "task-favorite", dict(id=1, favorite=True, account_id=1))
        self.accounts = Accounts(self.db)
        row, = self.rows(self.viewer)
        self.assertTrue(row["favorite"])
        self.assertFalse(row["can_edit"])
        self.assertFalse(self.rows(self.admin)[0]["favorite"])
        with self.assertRaises(PermissionError):
            self.accounts.write(self.viewer,"task-favorite",dict(id=2,favorite=True))
        self.accounts.write(self.viewer,"task-favorite",dict(id=1,favorite=False))
        self.assertFalse(self.rows(self.viewer)[0]["favorite"])

    def test_backup_with_and_without_drafts(self):
        self.db.execute("DROP TABLE workspace_draft")
        old = Backups(self.db,self.path).create()["name"]
        accounts = Accounts(self.db)
        backups = Backups(self.db,self.path)
        row = dict(id="one", d="2026-12-21", what="초안")
        accounts.write(self.admin, "workspace-draft", dict(id="one", version=0, row=row))
        safety = backups.restore(old)["safety"]
        self.assertEqual(accounts.drafts(self.admin), [])
        backups.restore(safety)
        self.assertEqual(accounts.drafts(self.admin)[0]["row"], row)

    def test_prior_schema_backup_is_restored_without_modifying_snapshot(self):
        with self.db:
            self.db.execute("DROP TABLE task_favorite")
            self.db.execute("DROP TABLE workspace_draft")
        old = Backups(self.db,self.path)
        name = old.create()["name"]
        self.accounts = Accounts(self.db)
        current = Backups(self.db,self.path)
        self.accounts.write(self.admin,"task-favorite",dict(id=1,favorite=True))
        safety = current.restore(name)["safety"]
        self.assertFalse(self.rows(self.admin)[0]["favorite"])
        current.restore(safety)
        self.assertTrue(self.rows(self.admin)[0]["favorite"])
        recovered = self.path.with_name("other.sqlite3")
        recover_as(old.folder / name,recovered)
        with closing(sqlite3.connect(recovered)) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM task_favorite").fetchone()[0],0)

    def test_registration_checks_revision_and_rolls_back_the_entire_batch(self):
        from backend.daily.workspace_drafts import DraftConflict
        draft = dict(kind="draft", id="alpha", version=0, row=dict(fields=dict(area="A")))
        def write(action, payload):
            return self.accounts.write(self.admin, action, payload)
        write("personal", draft)
        write("personal", dict(draft, version=1))
        task = dict(title="측정")
        data = dict(no="44", area="A", title="확인", draft_id="alpha",
                    draft_version=1, first_tasks=[task])
        with self.assertRaises(DraftConflict):
            write("kpis", data)
        data["draft_version"] = 2
        with self.assertRaisesRegex(ValueError, "초기 업무 2"):
            write("kpis", dict(data, first_tasks=[task, task]))
        self.assertEqual(len(self.accounts.kpi_drafts(self.admin)), 1)
        self.assertEqual(len(self.rows(self.admin)), 2)
        write("kpis", data)
        self.assertEqual(self.accounts.kpi_drafts(self.admin), [])
        self.assertEqual(len(self.rows(self.admin)), 3)

    def test_personal_scope_revisions_and_files(self):
        from backend.work.evidence import evidence
        from backend.daily.workspace_drafts import DraftConflict
        item = dict(kind="draft",id="alpha",version=0,row=dict(fields=dict(area="A")))
        self.accounts.write(self.admin,"personal",item)
        self.assertEqual(self.accounts.kpi_drafts(self.viewer),[])
        with self.assertRaises(PermissionError):
            self.accounts.write(self.viewer,"personal",item)
        with self.assertRaises(DraftConflict):
            self.accounts.write(self.admin,"personal",item)
        self.accounts.write(self.admin,"personal",dict(item,version=1,row=None))
        self.assertEqual(self.accounts.kpi_drafts(self.admin),[])
        with self.assertRaises(DraftConflict):
            self.accounts.write(self.admin,"personal",dict(item,version=2))
        files = [dict(name="sample.txt",data="YWJj")]
        entry = dict(kind="task",ref=2,files=files)
        stored, = evidence(self.accounts,self.admin,entry)
        with self.assertRaises(PermissionError):
            evidence(self.accounts,self.viewer,dict(id=stored["id"]))
        with self.assertRaises(PermissionError):
            evidence(self.accounts,self.viewer,dict(entry,ref=1))
        with self.assertRaises(PermissionError):
            self.accounts.write(self.viewer,"personal",dict(kind="kpi",id="2",favorite=True))
        self.assertEqual(evidence(self.accounts,self.admin,dict(id=stored["id"])),files[0])

    def test_quarter_and_handover(self):
        self.accounts.write(self.admin,"kpis",dict(no="1",quarter="2026Q4",title="Revision",area="A"))
        task = self.accounts.write(self.admin,"kpi-tasks",
            dict(kpi_no="1@2026Q4",title="검증",assignee="이",purpose="점검",status="진행 중"))
        self.accounts.manage(self.admin,dict(action="update",id=2,role="작성자",area="A",active=False,tasks=[task["id"]]))
        request = {"action":"reassign","task":task["id"],"from":2,"to":1}
        with self.assertRaises(PermissionError):
            self.accounts.manage(self.viewer,request)
        self.accounts.manage(self.admin,request)
        changed = next(t for t in self.rows(self.admin) if t["id"]==task["id"])
        self.assertEqual((changed["assignee"],changed["purpose"]),("관리","점검"))
        with self.assertRaises(PermissionError):
            self.accounts.manage(self.admin,request)

    def test_upgrade_without_new_tables(self):
        with self.db:
            for table in ("knowledge_case", "dashboard_access", "task_comment", "weekly_setting", "weekly_delivery", "monthly_progress",
                          "evidence_meta", "reference_name", "personal_item", "task_purpose", "evidence"):
                self.db.execute("DROP TABLE "+table)
        name = Backups(self.db,self.path).create()["name"]
        self.db.close()
        self.db = connect(self.path)
        self.addCleanup(self.db.close)
        self.accounts = Accounts(self.db)
        Backups(self.db,self.path).restore(name)
        self.assertEqual(len(self.rows(self.admin)),2)
        self.assertEqual(self.accounts.kpi_drafts(self.admin),[])
