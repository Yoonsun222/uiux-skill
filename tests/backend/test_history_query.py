import json
import unittest

from backend.migration.demo import sample
from backend.daily.history_query import history_page, HistorySearch
from unittest.mock import patch
from backend.database.store import connect, upload, preview, decide, save_workspace_records


class HistoryQueryTest(unittest.TestCase):
    def setUp(self):
        self.db = connect(":memory:")
        self.addCleanup(self.db.close)
        batch = upload(self.db, "sample.xlsx", *sample())
        row = preview(self.db, batch)["rows"][0]
        self.day = row["date"]
        decide(self.db, dict(row, action="신규", reviewer="검토자", no="041", reason="대조"))
        self.db.execute("INSERT INTO kpi(no,area,title) VALUES('2','R','측정')")
        self.db.execute("INSERT INTO task(id,kpi_no,title,area) VALUES(20,'2','전압','R')")
        self.db.commit()
        save_workspace_records(self.db, [
            dict(draft_id=str(i), task_id=20, work_date=self.day, task="전압", author="담당",
                 body=f"샘플 {i}", result="RF 확인", mode=0, conditions={"Step":"10 / 15","Recipe":"Ab"})
            for i in range(1,102)])

    def query(self, area="*", **params):
        return history_page(self.db, area, params)

    def test_order_and_page_boundaries(self):
        first = self.query()
        self.assertEqual(first["total"], 102)
        self.assertEqual([r["activity_id"] for r in first["rows"]], list(range(-101,-1)))
        last = self.query(page=99)
        self.assertEqual(last["page"], 2)
        self.assertEqual([r["activity_id"] for r in last["rows"]], [-1,1])

    def test_scoped_counts_and_selected_rows(self):
        result = self.query("R", q="없는값", selected=[1,-1])
        self.assertEqual(result["total"],0)
        self.assertEqual([r["activity_id"] for r in result["selected"]],[-1])
        calendar = self.query("장비A", day=self.day)
        self.assertEqual(calendar["counts"], {self.day:1})
        self.assertEqual(calendar["latest"], self.day)
        self.assertEqual(self.query("R", day="2000-01-01")["latest"], self.day)
        self.assertEqual(self.query("장비A", task=20)["total"],0)
        self.assertEqual(self.query(task=20)["total"],101)

    def test_filters_before_paging(self):
        self.assertEqual(self.query(q="샘플 #2", recipe="ab",step="10,15",mode=0)["total"],101)
        self.assertEqual(self.query(q="샘플",scope=2)["total"],0)
        self.assertEqual(self.query(q="RF 확인",scope=2)["total"],101)
        self.assertEqual(self.query(q="step",scope=1,area="R")["total"],101)
        self.assertEqual(self.query(step="1",area="R")["total"],101)
        self.assertEqual(self.query(start="2099-01-01")["total"],0)
        self.assertEqual(self.query(q="샘플 101")["rows"][0]["activity_id"],-101)

    def test_escaped_text_and_joined_fields_remain_searchable(self):
        raw = self.db.execute("SELECT payload FROM workspace_record WHERE id=1").fetchone()[0]
        with self.db:
            self.db.execute("UPDATE workspace_record SET payload=? WHERE id=1",
                            (json.dumps(dict(json.loads(raw), body="재확인")),))
            self.db.execute("UPDATE task SET area='검증팀' WHERE id=20")
        self.assertEqual(self.query(q="재확인")["rows"][0]["activity_id"], -1)
        self.assertEqual(self.query(q="검증팀")["total"],101)
        self.assertEqual(self.query(q="확인",scope=2,area="검증팀",page=2)["rows"][0]["activity_id"],-1)

    def test_calendar_and_latest_are_independent_of_empty_day(self):
        with self.db:
            self.db.execute("UPDATE workspace_record SET work_date='2027-01-03' WHERE id=1")
        week = self.query("R",day="2026-12-31")
        self.assertEqual(week["rows"],[])
        self.assertEqual(week["counts"],{"2027-01-03":1})
        self.assertEqual(week["latest"],"2027-01-03")
        self.assertEqual(self.query("R", start="2027-01-03",end="2027-01-03")["total"],1)

    def test_cached_pages_recheck_area_selection_and_edits(self):
        search = HistorySearch(self.db)
        params = {"q": "샘플"}
        first = search.page("R", params)
        self.assertEqual(first["total"], 101)
        with patch("backend.daily.history_query.matching_ids", side_effect=AssertionError("unexpected rescan")):
            page = search.page("R", dict(params, page=2, selected=[-50, 1]))
            self.assertEqual([row["activity_id"] for row in page["rows"]], [-1])
            self.assertEqual([row["activity_id"] for row in page["selected"]], [-50])
        self.assertEqual(search.page("elsewhere", params)["total"], 0)
        with self.db:
            self.db.execute("UPDATE workspace_record SET payload=json_set(payload,'$.body','수정') WHERE id=1")
        self.assertEqual(search.page("R", params)["total"], 100)
        with self.db:
            self.db.execute("UPDATE workspace_record SET payload=json_set(payload,'$.body','수정')")
            self.assertEqual(search.page("R", params)["total"], 0)
            self.db.rollback()
        self.assertEqual(search.page("R", params)["total"], 100)
        for i in range(6):
            search.page("R", {"q":str(i)})
        self.assertLessEqual(len(search.entries), 4)

    def test_dimension_prefilter_keeps_escaped_and_legacy_values(self):
        with self.db:
            self.db.execute("UPDATE workspace_record SET payload=? WHERE id=1", (
                json.dumps({"body":"측정","conditions":{"Recipe":"공정42","Step":"19 / 21"}}),))
        self.assertEqual(self.query(recipe="공정42",step="19,21")["total"], 1)
        self.assertEqual(self.query(recipe="공정4")["total"], 1)
