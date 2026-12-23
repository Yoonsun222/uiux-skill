import unittest
from backend.migration.demo import sample, encode
from backend.migration.extract import workbook
from backend.database.store import connect, upload, preview, decide

class EmbeddedTests(unittest.TestCase):
    def setUp(self):
        self.db=connect(':memory:')
        self.addCleanup(self.db.close)
        self.raw=sample(combined=True)[0]

    def check_book(self, blob):
        return preview(self.db,upload(self.db,'Daily.xlsx',blob))

    def test_embedded(self):
        report=self.check_book(self.raw)
        self.assertEqual(report['warnings'],[])
        self.assertEqual(len(report['rows']),11)
        self.assertEqual(len(report['registry']),4)
        self.assertEqual(report['registry']['041']['start'],'2026-11-01')
        self.assertFalse(any(r['sheet']=='KPI' for r in report['rows']))
        for area in ['Development','Infra','장비A']:
            x=next(r for r in report['rows'] if r['sheet']==area)
            decide(self.db,dict(x,action='신규',reviewer='테스트',etc=area=='Infra',no={'Development':'44','Infra':'','장비A':'041'}[area],reason='분류 및 원장 확인'))
        self.assertEqual(self.db.execute('SELECT count(*) FROM daily').fetchone()[0],3)
        self.assertEqual(report['batch'],upload(self.db,'copy.xlsx',self.raw,self.raw))

    def test_bad_header(self):
        w=workbook(self.raw)
        w['KPI']['B1']='unknown'
        r=self.check_book(encode(w))
        self.assertFalse(r['registry'])
        self.assertTrue(r['warnings'])
        self.assertFalse(any(t['sheet']=='KPI' for t in r['rows']))

    def test_shifted_header(self):
        w=workbook(self.raw)
        k=w['KPI']
        k['E2']='2026-12-18'
        k['F2']='완료'
        k.insert_rows(1,4)
        k.insert_cols(1,1)
        k.title=' kpi '
        r=self.check_book(encode(w))
        self.assertEqual(r['registry']['041']['result'],'완료')
        self.assertEqual(r['registry']['041']['end'],'2026-12-18')
        self.assertFalse(r['warnings'])

    def test_duplicate(self):
        w=workbook(self.raw)
        w['KPI'].append(['041','Infra',None,'다른 제목',None,None])
        r=self.check_book(encode(w))
        self.assertNotIn('041',r['registry'])
        self.assertTrue(r['warnings'])
