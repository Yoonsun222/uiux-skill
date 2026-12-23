import json, unittest, sqlite3
from backend.migration.demo import sample, Workbook, encode
from backend.database.store import connect, upload, decide, preview, resplit
from backend.migration.extract import parse, day, key


class ImportTests(unittest.TestCase):
    def setUp(self):
        self.db = connect(":memory:")
        self.blobs = sample()
        self.b = upload(self.db, "input.xlsx", *self.blobs)
        self.rows = preview(self.db, self.b)["rows"]
        self.first = self.rows[0]
        self.val = dict(self.first, action="신규", reviewer="검토자", no="041", reason="원장 확인")

    def tearDown(self):
        self.db.close()

    def test_legacy_candidate_can_be_previewed_and_approved(self):
        key = self.first["id"]
        payload = json.loads(self.db.execute(
            "SELECT payload FROM fragment WHERE id=?", (key,)).fetchone()[0])
        del payload["title_matching"]
        payload.update(no="041", title="이전 방식 제목")
        with self.db:
            self.db.execute("UPDATE fragment SET payload=? WHERE id=?", (json.dumps(payload), key))
        row = preview(self.db, self.b)["rows"][0]
        self.assertEqual((row["title"], row["no"]), (self.first["title"], ""))
        decide(self.db, dict(row, action="신규", reviewer="검토자", no="041", reason="원장 확인"))
        self.assertEqual(preview(self.db, self.b)["rows"][0]["no"], "041")

    def test_count(self):
        self.assertEqual(len(self.rows), 10)
        self.assertEqual(self.db.execute("SELECT count(*) FROM daily").fetchone()[0], 0)

    def test_dates(self):
        self.assertEqual(day("11/18(수)"), "")
        self.assertEqual(day("11/18(수)", 2026), "2026-11-18")
        self.assertEqual(day("2026.02.30"), "")
        self.assertEqual(self.rows[3]["date"], "2026-12-18")
        self.assertEqual(self.first["no"], "")
        self.assertEqual(self.first["source_no"], "041")
        self.assertIn("08-01", self.first["conditions"]["데이터기간"])

    def test_title_matching_ignores_number_column_and_heading_numbers(self):
        book = Workbook()
        sheet = book.active
        sheet.append(["날짜", "업무 내용", "KPI No."])
        for index, (label, no) in enumerate([
            ("[A] KPI14 RF 영향 분석", "55"),
            ("[A] KPI13 RF 영향 분석", "55"),
            ("[H] KP16 RF 영향 분석", "55"),
            ("[A] KPI16 RF 영향 분석", None),
        ], 1):
            sheet.append([f"2026-12-0{index}", label + "\n수행 내용: 비교 완료", no])
        batch = upload(self.db, "title.xlsx", encode(book))
        rows = preview(self.db, batch)["rows"]
        self.assertEqual([row["source_no"] for row in rows], ["55", "55", "55", ""])
        self.assertEqual([row["no"] for row in rows], [""] * 4)
        self.assertEqual([row["explicit_no"] for row in rows], ["14", "13", "16", "16"])
        self.assertEqual([row["same_title_count"] for row in rows], [3, 3, 1, 3])
        self.assertTrue(rows[1]["previous"].startswith("B2"))
        self.assertEqual(rows[2]["previous"], "")

    def test_diff(self):
        x = self.rows[2]
        self.assertIn("완료", x["changes"][0])
        self.assertEqual(x["repeat"], ["추출 완료"])
        self.assertEqual(x["next"], "결과 공유 예정")
        self.assertIn("19", x["diff"][0])
        self.assertEqual(
            [r["body"] for r in self.rows if r["monitor"]], ["정상", "정상"]
        )

    def test_replay(self):
        for _ in range(2):
            decide(self.db, self.val)
        self.assertEqual(upload(self.db, "rename.xlsx", *self.blobs), self.b)
        self.assertEqual(self.db.execute("select count(*) from daily").fetchone()[0], 1)
        self.assertEqual(
            self.db.execute(
                "select count(*) from condition_term where dimension='Step'"
            ).fetchone()[0],
            2,
        )

    def test_mismatch(self):
        with self.assertRaises(ValueError):
            decide(self.db, dict(self.val, **self.rows[6]))
        self.assertEqual(self.db.execute("select count(*) from task").fetchone()[0], 0)

    def test_hold_then_approve(self):
        decide(self.db, dict(self.val, action="보류", reason="확인 중"))
        self.assertEqual(preview(self.db, self.b)["rows"][0]["decision"], "보류")
        decide(self.db, self.val)
        self.assertEqual(self.db.execute("select count(*) from audit").fetchone()[0], 2)

    def test_correction(self):
        decide(self.db, self.val)
        v = dict(self.val, **self.rows[2])
        v.update(action="정정", no="041", target=1, reason="오타 수정", base=0)
        with self.assertRaises(ValueError):
            decide(self.db, v)
        decide(self.db, dict(v, base=1))
        self.assertEqual(self.db.execute("select version from daily").fetchone()[0], 2)
        self.assertEqual(
            self.db.execute("select count(*) from revision").fetchone()[0], 2
        )

    def test_split(self):
        v = dict(id=self.rows[7]["id"], reviewer="검토자", starts="")
        resplit(self.db, v)
        rows = preview(self.db, self.b)["rows"]
        self.assertEqual(len(rows), 9)
        resplit(
            self.db,
            dict(v, id=next(x["id"] for x in rows if x["cell"] == "B6"), starts="3"),
        )
        self.assertEqual(len(preview(self.db, self.b)["rows"]), 10)

    def test_general(self):
        v = dict(self.val, **self.rows[5])
        with self.assertRaises(ValueError):
            decide(self.db, v)
        decide(self.db, dict(v, etc=True, reason="일반 회의"))
        self.assertIsNone(self.db.execute("select kpi_no from daily").fetchone()[0])

    def test_explicit_map(self):
        b = upload(
            self.db,
            "map.xlsx",
            *self.blobs,
            {
                "sheets": {
                    "장비A": {
                        "day": "A",
                        "text": "B",
                        "no": "C",
                        "first": 2,
                        "year": 2026,
                    },
                    "관제": {
                        "layout": "horizontal",
                        "date_row": 1,
                        "no": "A",
                        "first_col": "B",
                    },
                }
            }
        )
        self.assertTrue(all(r["date"] for r in preview(self.db, b)["rows"]))

    def test_no_ledger(self):
        b = upload(self.db, "single.xlsx", self.blobs[0])
        x = preview(self.db, b)["rows"][0]
        self.assertFalse(x["no"])
        with self.assertRaises(ValueError):
            decide(self.db, dict(self.val, **x))


if __name__ == "__main__":
    unittest.main()
