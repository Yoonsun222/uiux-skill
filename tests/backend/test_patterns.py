import unittest
from backend.migration.patterns import original,html,render,summarize
from backend.migration.demo import varied,encode,Workbook
from backend.database.store import connect,upload,preview,decide

class TestPatterns(unittest.TestCase):
    def setUp(self):
        self.db=connect(':memory:')
        self.addCleanup(self.db.close)
        self.batch=upload(self.db,'demo',*varied())
        self.r=original(self.db,self.batch)

    def test_totals(self):
        t=self.r['total']
        self.assertEqual(t['n'],15)
        self.assertEqual(sum(t['styles'].values()),15)
        self.assertLess(t['cells'],15)
        self.assertEqual(t['counts']['title']+t['counts']['unknown'],15)
        self.assertEqual(t['counts']['monitor'],1)
        self.assertGreaterEqual(t['counts']['cumulative'],1)
        self.assertTrue(t['counts']['change'])
        self.assertEqual(t['counts'].get('multi',0),0)
        self.assertTrue(t['counts']['hint'])
        self.assertNotIn('KPI',[s['name'] for s in self.r['sheets']])

    def test_empty(self):
        report=summarize([],{},['<TEST>'])
        self.assertIn('&lt;TEST&gt;',html(report))
        self.assertIn('—',html(report))

    def test_original_unchanged(self):
        r=next(x for x in preview(self.db,self.batch)['rows'] if x['title']=='RF 영향 분석')
        decide(self.db,dict(r,title='새 제목',action='신규',reviewer='test',no='041',reason='원장 확인',conditions={}))
        self.assertEqual(original(self.db,self.batch),self.r)

    def test_privacy(self):
        text=html(self.r)
        for word in ['김연구','HERB','개인 메모','RF Power','data-sid','<script>']:
            self.assertNotIn(word,text)
        self.assertIn('data-sid',render(self.r,True))
