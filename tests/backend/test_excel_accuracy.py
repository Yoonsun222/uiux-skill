import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from backend.migration.demo import Workbook, encode
from backend.database.store import connect, decide, preview, upload


class ExcelAccuracyTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = str(Path(folder.name) / "review.db")
        self.db = connect(self.path)
        self.addCleanup(self.db.close)
        self.book = Workbook()
        self.sheet = self.book.active
        self.sheet.title = "장비A"
        ledger = self.book.create_sheet("KPI")
        ledger.append(["KPI No.", "Sheet", "KPI Title"])
        ledger.append([41, "장비A", "RF 분석"])
        ledger["A2"].number_format = "000"

    def report(self, cfg=None):
        self.blob = encode(self.book)
        self.batch = upload(self.db, "daily.xlsx", self.blob, cfg=cfg)
        return preview(self.db, self.batch)

    def test_reordered_columns_through_approval_and_reopen(self):
        s = self.sheet
        s.append(["작성자", "날짜", "업무 내용", "담당자", "KPI No."])
        s.append(["김작성", "2026-12-16", "제목: RF 분석\nStep: 10, 15\n추출 완료", "이담당", 41])
        s["E2"].number_format = "000"
        s.append(["최작성", None, "제목: 센서 점검\n정상", "박담당", None])
        s.merge_cells("B2:B3")
        s.append(["최작성", None, "제목: 조건 검토\n검토 중", None, None])
        rows = self.report()["rows"]
        fields = ("cell", "date", "author", "owner", "title", "body", "source_no", "no")
        self.assertEqual([tuple(r[k] for k in fields) for r in rows], [
            ("C2", "2026-12-16", "김작성", "이담당", "RF 분석", "추출 완료", "041", ""),
            ("C3", "2026-12-16", "최작성", "박담당", "센서 점검", "정상", "", ""),
            ("C4", "", "최작성", "", "조건 검토", "검토 중", "", ""),
        ])
        with self.assertRaisesRegex(ValueError, "수행일"):
            decide(self.db, dict(rows[2], action="신규", reviewer="검토자", etc=True, reason="일반"))
        self.assertEqual(self.db.execute("SELECT count(*) FROM daily").fetchone()[0], 0)
        decide(self.db, dict(rows[0], action="신규", reviewer="검토자", no="041", reason="원장 확인"))
        self.db.close()
        db = connect(self.path)
        self.addCleanup(db.close)
        self.assertEqual(upload(db, "rename.xlsx", self.blob), self.batch)
        self.assertEqual(db.execute("SELECT daily FROM batch").fetchone()[0], self.blob)
        record, = db.execute("SELECT * FROM daily_people")
        self.assertEqual(tuple(record[k] for k in ("cell", "work_date", "kpi_no", "task", "body", "author", "owners")),
                         ("C2", "2026-12-16", "041", "RF 분석", "추출 완료", "김작성", "이담당"))
        self.assertEqual(json.loads(record["conditions"])["Step"], "10, 15")

    def test_measurements_and_list_markers(self):
        self.sheet.append(["날짜", "업무 내용"])
        self.sheet.append(["2026-12-16", "제목: RF 분석\n-1.25 V\n2.50 V\n1) 확인 완료\n2. 공유 완료"])
        row, = self.report()["rows"]
        self.assertEqual(row["body"].splitlines(), ["-1.25 V", "2.50 V", "확인 완료", "공유 완료"])

    def test_author_is_not_a_reference_number(self):
        self.sheet.append(["날짜", "업무 내용", "작성자"])
        self.sheet.append(["2026-12-16", "제목: RF 분석\n추출 완료", "김작성"])
        row, = self.report()["rows"]
        self.assertEqual((row["author"], row["source_no"]), ("김작성", ""))

    def test_partial_mapping_does_not_copy_body_into_number(self):
        self.sheet.append(["2026-12-16", None, "제목: RF 분석\n추출 완료"])
        row, = self.report({"sheets": {"장비A": {"text": "C"}}})["rows"]
        self.assertEqual((row["body"], row["source_no"]), ("추출 완료", ""))

    def test_unlabelled_c_and_explicit_opt_out(self):
        self.sheet.append(["날짜", "업무 내용"])
        self.sheet.append(["2026-12-16", "제목: RF 분석\n추출 완료", "041"])
        self.assertEqual(self.report()["rows"][0]["source_no"], "041")
        cfg = {"sheets": {"장비A": {"no": None}}}
        self.assertEqual(self.report(cfg)["rows"][0]["source_no"], "")

    def test_error_coordinates_and_invalid_ledger(self):
        self.book["KPI"]["C2"] = "#REF!"
        self.sheet.append(["날짜", "업무 내용", "KPI No."])
        self.sheet.append(["=TODAY()", "제목: RF 분석\n추출 완료", "#N/A"])
        report = self.report()
        self.assertEqual(report["rows"], [])
        self.assertFalse(report["registry"])
        for address in ("장비A!A2", "장비A!C2", "KPI!C2"):
            self.assertIn(address, " ".join(report["warnings"]))
