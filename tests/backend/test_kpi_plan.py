import sqlite3
import tempfile
import unittest
from pathlib import Path

from backend.database.store import add_kpi, connect, list_kpis, management_history, save_kpi_management


class KpiPlanTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / "legacy.sqlite3"
        old = sqlite3.connect(path)
        old.execute("CREATE TABLE kpi(no TEXT PRIMARY KEY,area TEXT,title TEXT,source TEXT)")
        old.execute("INSERT INTO kpi VALUES('14','A','기존 KPI','{}')")
        old.commit()
        old.close()
        self.db = connect(path)
        self.addCleanup(self.db.close)

    def test_existing_kpi_and_history(self):
        row, = list_kpis(self.db)
        self.assertEqual((row["title"], row["assignee"], row["due_on"], row["priority"]),
                         ("기존 KPI", "", "", "보통"))
        edit = dict(no="14", action="edit", actor="작성자", title="수정")
        plan = dict(assignee="담당자", due_on="2028-02-29", priority="높음")
        save_kpi_management(self.db, dict(edit, **plan))
        save_kpi_management(self.db, edit)
        row, = list_kpis(self.db)
        self.assertEqual({key: row[key] for key in plan}, plan)
        save_kpi_management(self.db, dict(edit, due_on="", assignee=""))
        history = management_history(self.db, "kpi", "14")
        self.assertEqual(history[0]["detail"]["due_on"], "")
        self.assertEqual(history[1]["detail"]["due_on"], plan["due_on"])

    def test_invalid_plan_cannot_change_data(self):
        for invalid in (dict(priority="기타"), dict(due_on="2027-02-29"),
                        dict(due_on="20280229"), dict(assignee="A" * 101)):
            with self.subTest(invalid=invalid):
                with self.assertRaises(ValueError):
                    add_kpi(self.db, dict(no="15", title="추가", area="A", **invalid))
                with self.assertRaises(ValueError):
                    save_kpi_management(self.db, dict(no="14", action="edit", actor="A", title="수정", **invalid))
        self.assertEqual([row["title"] for row in list_kpis(self.db)], ["기존 KPI"])
        self.assertEqual(management_history(self.db, "kpi", "14"), [])
