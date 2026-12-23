import unittest

from backend.database.store import connect, save_workspace_records, workspace_history


class DailyRetryTests(unittest.TestCase):
    def setUp(self):
        self.db = connect(":memory:")
        self.addCleanup(self.db.close)
        self.row = dict(draft_id="first", work_date="2026-12-22", task="RF", body="original",
                        author="Lee", conditions={"Step": "15"})
        save_workspace_records(self.db, [self.row])

    def test_identical_retry_does_not_count_as_an_insert(self):
        result = save_workspace_records(self.db, [self.row])
        self.assertEqual(result["saved"], 0)
        self.assertEqual(len(workspace_history(self.db)), 1)

    def test_conflicting_retry_rolls_back_the_batch(self):
        for change in (dict(body="changed"), dict(author="Kim"), dict(work_date="2026-12-21"),
                       dict(conditions={"Step":"19"}), dict(change_plan=True, next_action="check")):
            with self.subTest(change=change):
                with self.assertRaisesRegex(ValueError, "초안"):
                    save_workspace_records(self.db, [
                        dict(self.row, draft_id="second"), dict(self.row, **change)])
                self.assertEqual([r["body"] for r in workspace_history(self.db)], ["original"])

    def test_retry_does_not_reapply_a_task_plan(self):
        self.db.execute("INSERT INTO kpi(no,area,title) VALUES('14','A','RF')")
        self.db.execute("INSERT INTO task(id,kpi_no,title,next_plan) VALUES(1,'14','RF','existing')")
        self.db.commit()
        row = dict(self.row, draft_id="task", task_id=1, next_action="existing", change_plan=False)
        save_workspace_records(self.db, [row])
        with self.db:
            self.db.execute("UPDATE task SET next_plan='newer'")
        self.assertEqual(save_workspace_records(self.db,[row])["saved"], 0)
        with self.assertRaises(ValueError):
            save_workspace_records(self.db, [dict(row, change_plan=True)])
        self.assertEqual(self.db.execute("SELECT next_plan FROM task").fetchone()[0], "newer")
