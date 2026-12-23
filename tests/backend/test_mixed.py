import unittest
from backend.migration.demo import mixed, encode
from backend.migration.extract import day, workbook, numbers
from backend.database.store import upload, connect, preview, decide, resplit

class Mixed(unittest.TestCase):
    def setUp(self):
        self.db=connect(':memory:')
        self.addCleanup(self.db.close)
        self.blob=mixed()[0]

    def rows(self,blob=None,cfg=None):
        self.b=upload(self.db,'Daily.xlsx',blob or self.blob,cfg=cfg)
        return preview(self.db,self.b)['rows']

    def candidate(self):
        r=next(t for t in self.rows(cfg={'year':2026}) if t['title']=='공통 분석')
        return dict(r,reviewer='test',action='신규',no='041',related='43',reason='원장 확인')

    def test_dates(self):
        for text in ['11/18(수)','11.18 (수요일)','11월 18일','11-18 수요일']:
            self.assertEqual(day(text,2026),'2026-11-18')
            self.assertEqual(day(text),'')
        self.assertEqual(day('2025-11-18',2026),'2025-11-18')
        self.assertFalse(day('02/29(목)',2026))
        self.assertFalse(next(t for t in self.rows() if t['title']=='공통 분석')['date'])

    def test_variable_start(self):
        w=workbook(self.blob)
        s=w.create_sheet('기타')
        s['B2']='이 문장은 제목입니다'
        s['A78']='12/18(금)'
        s['B78']='첫 작업'
        rows=self.rows(encode(w),{'year':2026})
        self.assertEqual([r['cell'] for r in rows if r['sheet']=='기타'],['B78'])
        self.assertEqual([r['cell'] for r in rows if r['sheet']=='Development'],['B8'])
        self.assertEqual([r['cell'] for r in rows if r['sheet']=='Infra'],['B5'])

    def test_ids(self):
        for txt in ['041, 43','041/43','041\n43','041 43','041；43','041,43,041']:
            self.assertEqual(numbers(txt),['041','43'])
        self.assertEqual(numbers('41-43'),['41-43'])

    def test_one_activity(self):
        v=self.candidate()
        for change in [dict(reason=''),dict(related='42'),dict(related='9999'),dict(related='041')]:
            with self.assertRaises(ValueError):decide(self.db,dict(v,**change))
        decide(self.db,v)
        rows=self.db.execute('select * from daily_linked').fetchall()
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]['kpi_no'],'041')
        self.assertEqual(rows[0]['related_kpis'],'43')

    def test_two_tasks(self):
        w=workbook(self.blob);s=w['장비A']
        s['B7']='전압 업무\n추출 완료\n온도 업무\n분석 완료'
        r=next(t for t in self.rows(encode(w),{'year':2026}) if t['cell']=='B7')
        resplit(self.db,dict(id=r['id'],reviewer='test',starts='3'))
        parts=[t for t in preview(self.db,self.b)['rows'] if t['cell']=='B7']
        self.assertEqual(len(parts),2)
        for part,no in zip(parts,['041','43']):
            decide(self.db,dict(part,reviewer='test',no=no,confirmed=True,action='신규',reason='개별 업무 확인'))
        self.assertEqual(self.db.execute('select count(*) from daily').fetchone()[0],2)

    def test_weekday_conflict(self):
        v=self.candidate()
        with self.assertRaises(ValueError):decide(self.db,dict(v,date='2025-11-18',reason=''))
