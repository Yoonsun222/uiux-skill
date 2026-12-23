import unittest
from backend.migration.demo import Workbook,encode
from backend.database.store import connect, upload,preview,decide

def year_book(dates,wide=False):
    w=Workbook()
    s=w.active
    s.title='Infra'
    if wide:
        s.append(['KPI No.']+dates)
        s.append(['13']+['점검\n확인 완료']*len(dates))
    else:
        s.append(['날짜','내용','KPI No.'])
        for d in dates:s.append([d,'점검\n확인 완료','13'])
    k=w.create_sheet('KPI')
    k.append(['KPI No.','Sheet','Start Date','KPI Title','End Date','KPI Result'])
    k.append(['13','Infra','2025-12-01','정기 점검','2026-02-01',''])
    return encode(w)

class CalendarTests(unittest.TestCase):
    def rows(self, dates,limits=(2024,2026),wide=False):
        self.db=connect(':memory:')
        self.addCleanup(self.db.close)
        b=upload(self.db,'Daily.xlsx',year_book(dates,wide),cfg={'year_range':list(limits)})
        return sorted(preview(self.db,b)['rows'],key=lambda x:x['id'])
    def test_increasing(self):
        r=self.rows(['12/31(수)','1/1(목)'])
        self.assertEqual([x['date_candidates'] for x in r],[['2025-12-31'],['2026-01-01']])
        self.assertTrue(all(not x['date'] for x in r))
        self.assertNotIn('in_period',r[1])
    def test_desc_and_duplicate(self):
        r=self.rows(['1/1(목)','1/1(목)','12/31(수)'])
        self.assertEqual(r[2]['date_candidates'],['2025-12-31'])
        self.assertIn('최신 순',r[0]['year_basis'])
    def test_wide(self):
        r=self.rows(['12/31(수)','1/1(목)'],wide=True)
        self.assertEqual(r[0]['date_candidates'],['2025-12-31'])
    def test_year_anchor(self):
        r=self.rows(['2025-12-31','1/1','1/2'])
        self.assertEqual(r[2]['date_candidates'],['2026-01-02'])
    def test_ambiguous(self):
        r=self.rows(['11/18(수)'],(2010,2026))[0]
        self.assertIn('2020-11-18',r['date_candidates'])
        self.assertIn('2026-11-18',r['date_candidates'])
        self.assertFalse(r['date'])
    def test_conflict(self):
        r=self.rows(['12/31(수)','1/1(수)','1/2(목)','1/3(금)'])
        self.assertTrue(r[0]['year_conflict'])
        with self.assertRaises(ValueError):
            decide(self.db,dict(r[0],action='신규',date='2025-12-31',picked='2025-12-31',reviewer='테스트'))
    def test_approval(self):
        r=self.rows(['12/31(수)','1/1(목)'])[0]
        decide(self.db,dict(r,action='신규',date='2025-12-31',picked='2025-12-31',reviewer='테스트',no='13',reason='원장 확인'))
        self.assertIn('검토자 선택',self.db.execute('SELECT reason FROM daily').fetchone()[0])
    def test_leap(self):
        r=self.rows(['2/29(목요일)'])[0]
        self.assertEqual(r['date_candidates'],['2024-02-29'])
