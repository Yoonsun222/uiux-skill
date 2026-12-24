import unittest
from datetime import datetime
from io import BytesIO
from unittest.mock import patch

from openpyxl import load_workbook

from backend.admin.accounts import Accounts, PUBLIC
from backend.api.routes import authorize
from backend.daily.export import CUT, export
from backend.daily.history_query import history_page
from backend.database.store import connect, save_workspace_records


class ExportTest(unittest.TestCase):
    def setUp(self):
        self.db = connect(":memory:")
        self.addCleanup(self.db.close)
        self.auth = Accounts(self.db)
        with patch("backend.admin.accounts.password_hash", return_value="00:00"):
            self.auth.manage(None, dict(action="setup", login="root", name="관리", password=""))
            self.admin = self.user("root")
            for login, name, role, area in (("lee","이","작성자","R1"), ("kim","김","작성자","R2"),
                                            ("view","조회","조회자","R1")):
                self.auth.manage(self.admin, dict(action="create", login=login, name=name, role=role,
                                                  area=area, password=""))
        for no, area in (("1","R1"),("2","R2")):
            self.auth.write(self.admin,"kpis",dict(no=no,title="KPI "+no,area=area))
        self.task = self.add(kpi_no="1",title="전압")["id"]

    def user(self, login):
        return dict(self.db.execute(f"SELECT {PUBLIC} FROM account WHERE login=?", (login,)).fetchone())

    def add(self, **data):
        return self.auth.write(self.admin,"kpi-tasks",data)

    def record(self, key, day="2026-12-01", **data):
        save_workspace_records(self.db,[dict(dict(draft_id=key,task_id=self.task,task="전압",work_date=day,
                                                  body="확인",author="이",owners="이, 관리"),**data)])

    def sheet(self, **params):
        book = load_workbook(BytesIO(export(self.db,self.admin,params)))
        rows = list(book.active.iter_rows(values_only=True))
        return book.active, [dict(zip(rows[0],row)) for row in rows[1:]]

    def test_one_row_per_activity_with_literal_text(self):
        sets = [dict.fromkeys(("호기","Recipe","PM","Step","Sensor"),"X") | {"호기":unit} for unit in ("E1","E2","E3")]
        self.record("1",body="=1+1",result="줄1\n줄2\x07",mode=1,condition_sets=sets)
        self.record("2",day="2026-12-02",body="가"*40000)
        self.record("3",day="2027-01-01")
        sheet, rows = self.sheet(kind="period",start="2026-12-01",end="2026-12-31")
        self.assertEqual([row["업무일"] for row in rows],[datetime(2026,12,2),datetime(2026,12,1)])
        self.assertEqual(rows[1]["수행 내용"],"=1+1")
        self.assertEqual(sheet["F3"].data_type,"s")
        self.assertEqual(rows[1]["결과"],"줄1\n줄2")
        self.assertEqual(rows[1]["호기"],"E1 / E2 / E3")
        self.assertEqual(len(rows[0]["수행 내용"]),32767)
        self.assertTrue(rows[0]["수행 내용"].endswith(CUT))
        self.assertEqual(sheet.auto_filter.ref.split(":")[1],sheet.cell(3,sheet.max_column).coordinate)
        self.assertEqual(len(self.sheet(kind="kpi",no="1")[1]),3)
        action, target = self.db.execute("SELECT action,target FROM activity_log ORDER BY id DESC").fetchone()
        self.assertEqual((action,target),("Excel 내보내기","KPI #1 KPI 1 · 3건"))

    def test_filters_scope_and_limit(self):
        self.record("1")
        self.record("2",author="관리",owners="관리")
        self.record("3",author="이순",owners="이순")
        day = dict(start="2026-12-01",end="2026-12-01")
        self.assertEqual(history_page(self.db,"*",dict(day,author="이"))["total"],1)
        self.assertEqual(history_page(self.db,"*",dict(day,member="관리"))["total"],2)
        self.assertEqual(len(self.sheet(kind="period",member="관리",**day)[1]),2)
        with patch("backend.daily.export.LIMIT",2), self.assertRaisesRegex(ValueError,"2건"):
            export(self.db,self.admin,dict(day,kind="period"))
        for params in ({}, dict(kind="period",start="2026-12-02",end="2026-12-01"),
                       dict(kind="period",start="2020-01-01",end="2020-01-02"), dict(kind="kpi",no="2")):
            with self.subTest(params=params), self.assertRaises(ValueError):
                export(self.db,self.admin,params)
        with self.assertRaises(PermissionError):
            export(self.db,dict(self.admin,area="R1"),dict(kind="kpi",no="2"))

    def test_only_administrators_reach_export_and_import_counts(self):
        for action in ("export","import-pending"):
            authorize(action,self.admin)
            with self.assertRaises(PermissionError):
                authorize(action,self.user("lee"))

    def test_task_members_and_activity_counts(self):
        lee, kim, view = (self.user(name)["id"] for name in ("lee","kim","view"))
        self.record("1")
        shared = self.add(kpi_no="1",title="공동",members=[lee])["id"]
        self.assertIn(shared,self.auth.members(self.user("lee")))
        for members in ([kim],[view],[lee,999],["1"],"1"):
            with self.subTest(members=members), self.assertRaises(ValueError):
                self.add(kpi_no="1",title="거절",members=members)
        from backend.database.store import list_kpis, list_workspace_tasks
        tasks = {t["title"]:t for t in self.auth.scope(self.admin,list_workspace_tasks(self.db),"workspace-tasks")}
        self.assertEqual(set(tasks),{"전압","공동"})
        self.assertEqual(tasks["공동"]["members"],["관리","이"])
        self.assertEqual([tasks[t]["activities"] for t in ("전압","공동")],[1,0])
        self.assertEqual([t["activities"] for t in list_kpis(self.db)[0]["tasks"]],[1,0])
