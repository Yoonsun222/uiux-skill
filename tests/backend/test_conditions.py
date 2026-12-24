import unittest

from backend.daily.conditions import record_conditions
from backend.daily.history_query import history_page
from backend.database.store import connect, save_workspace_records


class ConditionTests(unittest.TestCase):
    def setUp(self):
        self.db = connect(":memory:")
        self.addCleanup(self.db.close)
        self.a = {"호기": "E1", "Recipe": "A/B", "PM": "P1", "Step": "10, 15", "Sensor": "RF/Power"}
        self.b = dict(self.a, Recipe="R,2")
        self.row = dict(task="RF", work_date="2026-12-16", body="확인", draft_id="1",
                        mode=2, condition_sets=[self.a, self.b])

    def query(self, **params):
        return history_page(self.db, "*", params)["rows"]

    def test_snapshot_roundtrip_retry_and_legacy_lookup(self):
        legacy = dict(task="기존", work_date="2026-12-16", body="확인", draft_id="2",
                      mode=0, conditions={"Step": "10 / 15", "Recipe": "Old"})
        save_workspace_records(self.db, [self.row, legacy])
        save_workspace_records(self.db, [self.row, legacy])
        self.assertEqual(len(self.query(step="15,10")), 2)
        self.assertEqual(self.query(recipe="Old")[0]["conditions"], legacy["conditions"])
        for query in ({"recipe": "a/b"}, {"recipe": "R,2"}, {"sensor": "RF/Power"}):
            row, = self.query(**query)
            self.assertEqual(row["condition_sets"], [self.a, self.b])
            self.assertEqual(row["conditions"]["Recipe"], "A/B / R,2")
        for query in ({"recipe": "A"}, {"recipe": "R"}, {"sensor": "Power"}, {"step": "1"}):
            self.assertTrue(self.query(**query))
        self.assertEqual(len(self.query(recipe=" a, r ", sensor="pow", step="1, 5")), 1)
        self.assertEqual(len(self.query(recipe="LD")), 1)
        for query in ({"recipe": "B / R"}, {"recipe": "R,Z"}, {"sensor": "watt"}, {"step": "99"}):
            self.assertFalse(self.query(**query))

    def test_invalid_pairs_do_not_partially_publish(self):
        for change in (dict(mode=0), dict(mode=1), dict(condition_sets=[self.a, self.a]),
                       dict(condition_sets=[self.a, {}]), dict(conditions={"Recipe": "other"})):
            with self.subTest(change=change), self.assertRaises(ValueError):
                save_workspace_records(self.db, [self.row, dict(self.row, draft_id="2", **change)])
        self.assertEqual(self.query(), [])

    def test_single_unit_and_multi_field_modes(self):
        for mode, sets in [(0, [self.a]), (1, [self.a, dict(self.a, 호기="E2")]),
                           (3, [self.a, dict(self.b, Step="19")])]:
            result = record_conditions(dict(mode=mode, condition_sets=sets))
            self.assertEqual(result["condition_sets"], sets)

    def test_several_targets_keep_order_and_must_differ(self):
        units = [dict(self.a, 호기=unit) for unit in ("E1", "E2", "E3")]
        result = record_conditions(dict(mode=1, condition_sets=units))
        self.assertEqual(result["conditions"]["호기"], "E1 / E2 / E3")
        save_workspace_records(self.db, [dict(self.row, mode=1, condition_sets=units)])
        self.assertEqual(len(self.query(unit="e3, e1")), 1)
        for extra in (dict(units[0]), dict(units[0], 호기="e2"), dict(units[0], 호기=""),
                      dict(units[0], 호기="E4", Recipe="Z")):
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                record_conditions(dict(mode=1, condition_sets=units + [extra]))
        with self.assertRaises(ValueError):
            record_conditions(dict(mode=1, condition_sets=[dict(self.a, 호기=str(i)) for i in range(9)]))
