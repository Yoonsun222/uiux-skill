import unittest
from backend.migration.demo import Workbook, encode
from backend.migration.extract import parse,split
from backend.database.store import connect,upload,preview,decide

def example5():
    w=Workbook()
    k=w.active;k.title='KPI'
    k.append(['KPI No.','Sheet','Start Date','KPI Title','End Date','KPI Result'])
    k.append(['041','장비A','2025-12-01','RF 검토',None,None])
    s=w.create_sheet('장비A')
    s.append(['날짜','업무 내용','KPI No.','작성자','담당자'])
    s.append(['2026-11-18','1. HERB Voltage 분석 건 (김연구, 이실험)\n→ Step : 10, 15\n1) 데이터 추출 완료','041','최기록',None])
    s.append(['2026-11-19','- V11 A2 One body Issue\n→ 담당자 : 박가상\n→ 분석 진행','041','김작성','이가상'])
    s.append(['2026-11-20','[RF 분석]\n작성자: 최기록\n분석 진행\n결과: 미확정','041','김작성',None])
    s.append(['2026-11-21','고객사 요청으로 데이터 추출 및 분석 진행\n추가 자료 요청 예정','041',None,None])
    return encode(w)

class PeopleTest(unittest.TestCase):
    def setUp(self):
        self.db=connect(':memory:')
        self.addCleanup(self.db.close)
        self.rows=preview(self.db,upload(self.db,'example.xlsx',example5()))['rows']
    def test_hint_only(self):
        r=self.rows[0]
        self.assertEqual(r['name_hints'],['김연구','이실험'])
        self.assertEqual(r['owner'],'')
        self.assertEqual(r['author'],'최기록')
        self.assertEqual(r['conditions']['Step'],'10, 15')
    def test_mixed(self):
        r=self.rows[1]
        self.assertEqual(r['owner'],'박가상 · 이가상')
        self.assertEqual(r['body'],'분석 진행')
        self.assertEqual(r['title'],'V11 A2 One body Issue')
        self.assertIn('담당자 여러 위치 확인',r['flags'])
    def test_conflict(self):
        r=self.rows[2]
        self.assertEqual(r['author'],'')
        self.assertIn('작성자 표기 충돌',r['flags'])
        self.assertEqual(r['title'],'RF 분석')
    def test_body(self):
        r=self.rows[3]
        self.assertFalse(r['title'])
        self.assertEqual(r['body'],'고객사 요청으로 데이터 추출 및 분석 진행')
        self.assertEqual(r['next'],'추가 자료 요청 예정')
    def test_assignment(self):
        decide(self.db,dict(self.rows[1],action='신규',reviewer='test',no='041',reason='원장 확인'))
        saved=self.db.execute('select * from daily_people').fetchone()
        self.assertEqual(set(saved['owners'].split(', ')),{'이가상','박가상'})
        self.assertEqual(saved['author'],'김작성')
        self.assertEqual(saved['reviewer'],'test')
    def test_technical(self):
        self.assertFalse(parse('RF 분석 (PM1)\n점검')['name_hints'])
        r=parse('제목: RF 분석 (담당자: 박가상)\n점검')
        self.assertEqual((r['title'],r['owner']),('RF 분석','박가상'))
    def test_sections(self):
        r=parse('업무명: 검증\n진행사항\n데이터 추출\n[결과]\n이상 없음\n다음 할 일:\n공유')
        self.assertEqual((r['lines'],r['result'],r['next']),(['데이터 추출'],'이상 없음','공유'))
    def test_multi(self):
        self.assertEqual(len(split('[RF 분석]\n1) 확인\n2) 추가 검증\n[온도 분석]\n완료')),2)
