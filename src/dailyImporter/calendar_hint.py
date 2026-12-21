"""Read-only hints from one worksheet's original physical order."""
from datetime import date
from itertools import groupby
import re
import unicodedata


def weekday(raw):
    text = unicodedata.normalize("NFKC", str(raw)).strip()
    match = re.search(r"(?:\(\s*([월화수목금토일])(?:요일)?\s*\)|([월화수목금토일])요일)$", text)
    if match:
        return "월화수목금토일".index(match[1] or match[2])
    return None


def mismatch(raw, iso):
    w = weekday(raw)
    return bool(iso and w is not None and w != date.fromisoformat(iso).weekday())


def sequences(points, direction, lower, upper):
    """Enforce order without treating arbitrary out-of-order notes as rollovers."""
    offsets = []
    offset = 0
    prev = None
    for _, md, _, _ in points:
        if prev and direction * (md - prev) < 0:
            edge = (prev // 100, md // 100)
            if edge != ((12, 1) if direction == 1 else (1, 12)):
                return []
            offset += direction
        prev = md
        offsets.append(offset)
    valid = []
    for initial in range(lower, upper + 1):
        for step, (_, _, allowed, _) in zip(offsets, points):
            if initial + step not in allowed:
                break
        else:
            valid.append([initial + step for step in offsets])
    return valid


def annotate(rows, config, reg, day):
    for sheet, chunk in groupby(rows, lambda x: x['sheet']):
        local = config.get('sheets', {}).get(sheet, {})
        limits = local.get('year_range',config.get('year_range',[2000,date.today().year]))
        if not isinstance(limits,list) or len(limits)!=2:
            raise ValueError('year_range 예시 [2023, 2026]')
        lo, hi = map(int, limits)
        if not 1900 <= lo <= hi <= 9999 or hi-lo>100:
            raise ValueError('연도 범위는 1900년 이후, 최대 101개 연도로 지정하세요.')
        order = local.get('order',config.get('order','auto'))
        if order not in ('auto','asc','desc'):
            raise ValueError('order는 auto, asc, desc 중 하나입니다.')
        # Keep the coordinates of date cells, not Activity order or KPI partitions.
        cells={}
        for r in chunk:
            cells.setdefault(r['date_cell'],[]).append(r)
        points=[]
        for linked in cells.values():
            r=linked[0]
            raw=r['source_date']
            ref=day(raw,2000)
            if not ref:
                continue
            md=int(ref[5:7])*100+int(ref[8:])
            if r['date']:
                yr=int(r['date'][:4])
                eligible={yr:r['date']} if not mismatch(raw,r['date']) else {}
            else:
                eligible={}
                w=weekday(raw)
                for yr in range(lo,hi+1):
                    try:
                        dt=date(yr,md//100,md%100)
                    except ValueError:
                        continue
                    if w is None or w==dt.weekday():
                        eligible[yr]=dt.isoformat()
            points.append((linked,md,eligible,weekday(raw)))
        if not points or all(p[0][0]['date'] for p in points): continue
        directions=[]
        paths=[]
        for sign,mode,label in [(1,'asc','오래된 순'),(-1,'desc','최신 순')]:
            if order not in ('auto',mode):continue
            found=sequences(points,sign,lo,hi)
            if found:
                directions.append(label)
                paths.extend(found)
        edge=any({a[1]//100,b[1]//100}=={1,12} for a,b in zip(points,points[1:]))
        count=sum(p[3] is not None for p in points)
        fixed=sum(bool(p[0][0]['date']) for p in points)
        explain=f'{lo}~{hi}년 · 요일 {count}곳 · 연도 명시/지정 {fixed}곳'
        if paths:
            explain+=' · '+('방향 미확정' if len(directions)>1 else directions[0])
            if edge:explain+=' · 12월/1월 인접 날짜 대조'
        else:
            explain+=' · 순서·연도·요일 충돌. 이 날짜만 따로 대조'
        for i,(linked,_,eligible,w) in enumerate(points):
            if linked[0]['date']:continue
            values=sorted({eligible[p[i]] for p in paths}) if paths else sorted(eligible.values())
            if not paths and w is None:values=[]
            for r in linked:
                r['year_basis']=explain
                r['date_candidates']=values
                r['year_conflict']=not bool(paths)
                r['flags'].append('연도 후보 '+str(len(values))+'개' if values else '연도 근거 추가 확인')
                # KPI dates are context only. Never discard a day outside the request.
                record=reg.get(r['no'],{})
                a,b=day(record.get('start')),day(record.get('end'))
                if a and b and a<=b:
                    r['in_period']=[v for v in values if a<=v<=b]
