"""Daily extraction diagnostics, computed on raw candidates before review."""
from collections import Counter, defaultdict
from pathlib import Path
from html import escape
import re
import json
from backend.migration.extract import compare, key, title_prefix, heading, bracket, extract_book, workbook
from backend.database.store import title_based_candidate

LABELS = {
    "title": "제목 추출", "kpi": "KPI 일치", "owner": "담당자 표기",
    "hint": "괄호 후보", "condition": "조건 추출", "date": "업무일 확정값",
    "cumulative": "누적 의심", "unknown": "제목 미분류", "multi": "복수 KPI",
    "monitor": "반복 점검", "change": "상태 변화", "year": "연도 확인",
}
CONDITIONS = ('Recipe','Step','Sensor','호기','PM','데이터기간')
def style(x):
    first = next((s.strip() for s in x['fragment'].splitlines() if s.strip()),'')
    if title_prefix(first)[2]: return 'KPI 번호로 시작'
    if heading.match(first): return '제목 라벨'
    if re.match(r'^\d+[.)]\s*(?!\d)',first):return '숫자와 구분점'
    if bracket.match(first):return '대괄호'
    if re.match(r'^[-–]',first):return '하이픈'
    if re.match(r'^[^\w\s]',first):return '기타 기호'
    return '일반 첫 줄 제목' if x.get('title') else '제목 없는 서술 등'

def metrics(rows,reg):
    """Summarize one sheet. Keep IDs only for local inspection, never raw text."""
    styles=Counter()
    conditions=Counter()
    counts=Counter()
    members=defaultdict(list)
    shape_ids=defaultdict(list)
    prev={}
    cells=set()
    unclassified=Counter()
    for x in sorted(rows,key=lambda v:(v['date'] or '9999',v['id'])):
        cells.add(x['cell'])
        tag=style(x)
        styles[tag]+=1
        shape_ids[tag].append(x['id'])
        numbers=set(x.get('kpi_candidates',[]))
        if x['no']:numbers.add(x['no'])
        linked=bool(numbers) and all(n in reg and key(reg[n]['sheet'])==key(x['sheet']) for n in numbers)
        k=(x.get('classification',''),key(x['title']))
        comparable=x['title'] and x['date']
        older=prev.get(k) if comparable else None
        if older and older['date']==x['date']:older=None
        delta=compare(x,older)
        if comparable:prev[k]=x
        fields=[n for n in CONDITIONS if x['conditions'].get(n,'').strip()]
        conditions.update(fields)
        repeated=bool(older and delta['repeat'])
        flags=dict(title=x['title'],unknown=not x['title'],owner=x.get('owner'),
                   hint=x.get('name_hints'),kpi=linked,condition=fields,date=x['date'],
                   year=not x['date'],multi=len(numbers)>1,change=delta['changes'],
                   monitor=repeated and delta['monitor'],cumulative=repeated and not delta['monitor'])
        if not x['title']:unclassified[tag]+=1
        for field,yes in flags.items():
            if yes:
                counts[field]+=1
                members[field].append(x['id'])
    return dict(n=len(rows),cells=len(cells),counts=dict(counts),styles=dict(styles.most_common()),
                unknown=dict(unclassified.most_common()),conditions=dict(conditions.most_common()),
                members=dict(members),shape_ids=dict(shape_ids))

def summarize(rows,reg,areas=()):
    by_sheet={name:[] for name in areas}
    for row in rows:by_sheet.setdefault(row['sheet'],[]).append(row)
    sheets=[dict(name=name,**metrics(items,reg)) for name,items in by_sheet.items()]
    total=dict(name='전체',n=sum(d['n'] for d in sheets),cells=sum(d['cells'] for d in sheets))
    for field in ['counts','styles','unknown','conditions']:
        total[field]=dict(sum((Counter(s[field]) for s in sheets),Counter()).most_common())
    for field in ['members','shape_ids']:
        merged=defaultdict(list)
        for sheet in sheets:
            for k,v in sheet[field].items():merged[k].extend(v)
        total[field]=dict(merged)
    return dict(total=total,sheets=sheets,labels=LABELS)

def original(db,b):
    # Do not feed reviewed values back into the initial detection rates.
    binfo=db.execute('SELECT registry,mapping,daily FROM batch WHERE id=?',(b,)).fetchone()
    if binfo is None:raise ValueError('배치가 없습니다.')
    cfg=json.loads(binfo['mapping'])
    from openpyxl import load_workbook
    from io import BytesIO
    book=load_workbook(BytesIO(binfo['daily']),read_only=True,keep_links=False)
    try:areas=[n for n in book.sheetnames if key(n)!='kpi' and not cfg.get('sheets',{}).get(n,{}).get('skip')]
    finally:book.close()
    rows=[title_based_candidate(dict(json.loads(r[1]),id=r[0])) for r in db.execute(
        "SELECT id,payload FROM fragment WHERE batch_id=? AND decision<>? ORDER BY id",(b,'재분할'))]
    return summarize(rows,json.loads(binfo['registry']),areas)

def pct(n,d):
    return f'{n} ({n/d:.1%})' if d else '—'

def render(report, interactive=False):
    out=['''<div class="pat"><h2>Daily 패턴 분석</h2>
    <p>승인 전 추출값 기준 · 분리된 업무 조각 수가 분모입니다. 추출률은 정확도가 아닙니다.</p>''']
    summary=report['total']
    def celltext(t):return escape(str(t))
    def link(sid,field,n,txt,category='members'):
        if not interactive or not n:return celltext(txt)
        return f'<button class="plink" data-sid="{sid}" data-type="{category}" data-code="{celltext(field)}">{celltext(txt)}</button>'
    out.append('<div class="figs">')
    for title,n in [('원본 셀',summary['cells']),('업무 조각',summary['n']),('제목 미분류',summary['counts'].get('unknown',0)),('연도 확인',summary['counts'].get('year',0))]:
        out.append(f'<div>{title}<strong>{n:,}</strong></div>')
    out.append('</div><h3>시트별 추출 현황</h3>')
    if interactive:out.append('<p>표에서 건수를 누르면 해당 원문 목록을 볼 수 있습니다.</p>')
    out.append('<div class="scroll"><table><thead><tr><th>Sheet</th><th>원본 셀</th><th>업무 조각</th>')
    fields=['title','kpi','owner','condition','cumulative','unknown','year','multi','hint','monitor','change']
    out.extend(f'<th>{LABELS[k]}</th>' for k in fields)
    out.append('</tr></thead><tbody>')
    for sid,s in enumerate([summary]+report['sheets']):
        out.append(f'<tr><th>{celltext(s["name"])}</th><td>{s["cells"]}</td><td>{s["n"]}</td>')
        for k in fields:
            n=s['counts'].get(k,0)
            out.append('<td>'+link(sid,k,n,pct(n,s['n']))+'</td>')
        out.append('</tr>')
    out.append('</tbody></table></div>')
    for sid,s in enumerate([summary]+report['sheets']):
        out.append('<details '+('open' if not sid else '')+'><summary>'+celltext(s['name'])+' · 첫 줄 패턴과 분석 조건</summary>')
        for tag,n in s['styles'].items():
            out.append('<div class="bars"><div>'+link(sid,tag,n,tag,'shape_ids')+'</div><meter min="0" max="'+str(s['n'])+'" value="'+str(n)+'"></meter><div>'+pct(n,s['n'])+' · 제목 미분류 '+str(s['unknown'].get(tag,0))+'건</div></div>')
        out.append('<p>조건별 추출　'+('　'.join(f'{k} {s["conditions"].get(k,0)}건' for k in CONDITIONS))+'</p></details>')
    out.append('''<p>제목 미분류는 제목이 비어 있는 조각입니다. KPI 일치는 원문 번호가 모두 원장과 같은 시트에 있는 경우입니다. 괄호 후보는 담당자 표기와 별도입니다. 조건 추출은 표시한 6개 중 하나 이상입니다.</p>
    <p>누적 의심은 날짜가 확인된 같은 시트·분류·제목의 직전 기록과 같은 수행 문장이 있는 경우입니다. 반복 점검은 별도로 셉니다. 연도 확인에는 날짜 자체 누락도 포함됩니다. 시트별 0건은 원본 열과 추출 경고를 먼저 확인하세요.</p></div>''')
    return ''.join(out)

CSS=""" .pat{font:14px/1.6 system-ui,sans-serif;color:#16253e}.pat .scroll{overflow:auto}.pat table{border-collapse:collapse;white-space:nowrap;font-size:13px;width:100%}.pat td,.pat th{padding:9px;border-bottom:1px solid #dce4ed;text-align:right}.pat th{background:#f3f6fb}.pat tr th:first-child{text-align:left;position:sticky;left:0}.pat .plink{padding:0;color:#2959d8;border:0;font:inherit;text-decoration:underline;cursor:pointer}.pat .figs{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}.pat .figs div{padding:14px 20px;background:#fff;border:1px solid #e1e7f0;border-radius:16px;box-shadow:0 4px 16px #19346008}.pat strong{display:block;font-size:26px;color:#2959d8}.pat .bars{display:grid;grid-template-columns:155px minmax(60px,1fr) 220px;gap:10px;align-items:center;min-width:490px}.pat meter{width:100%;height:20px}.pat details{background:white;border:1px solid #e1e7f0;border-radius:14px;padding:16px;margin:12px 0;overflow:auto}.pat summary{font-weight:bold;cursor:pointer}.pat p{color:#52687d}"""
def html(report):
    return '<!doctype html><html lang="ko"><meta charset="utf-8"><title>DeepFlow · 패턴 분석</title><style>body{padding:2%;background:#f5f7fb;max-width:1232px;margin:auto}'+CSS+'</style>'+render(report)+'</html>'

if __name__=='__main__':
    import argparse
    a=argparse.ArgumentParser()
    a.add_argument('daily',type=Path)
    a.add_argument('--config',type=Path)
    a.add_argument('--output',type=Path,default=Path('patterns.html'))
    args=a.parse_args()
    config=json.loads(args.config.read_text(encoding='utf-8-sig')) if args.config else {}
    blob=args.daily.read_bytes()
    reg,rows,warnings=extract_book(blob,b'',config)
    for i,r in enumerate(rows):r['id']=i
    for msg in warnings:print(msg)
    sheets=[n for n in workbook(blob).sheetnames if key(n)!='kpi' and not config.get('sheets',{}).get(n,{}).get('skip')]
    with args.output.open('x',encoding='utf8') as f:f.write(html(summarize(rows,reg,sheets)))
    print(args.output.resolve())
