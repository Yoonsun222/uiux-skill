"""Daily workbook reader. Never executes formulas or external links."""

import io, re, unicodedata
from backend.migration.people import people, combine, PAREN, LABEL
from backend.migration.calendar_hint import annotate, mismatch as weekday_mismatch
from datetime import date, datetime
from collections import defaultdict
from openpyxl import load_workbook
from openpyxl.utils import column_index_from_string as col


def clean(v):
    return "" if v is None else str(v).strip()


def key(v):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", clean(v))).casefold()


def day(v, year=None):
    if isinstance(v, datetime):
        return v.date().isoformat()
    if isinstance(v, date):
        return v.isoformat()
    s = unicodedata.normalize("NFKC",clean(v))
    s = re.sub(r"\s*(?:\(\s*[월화수목금토일](?:요일)?\s*\)|[월화수목금토일]요일)\s*$","",s)
    m = re.fullmatch(
        r"(?:(\d{4})\s*[./년-]\s*)?(\d{1,2})\s*[./월-]\s*(\d{1,2})\s*[일.]?(?: 00:00:00)?",
        s,
    )
    if not m:
        return ""
    y, a, b = m.groups()
    try:
        return date(int(y or year), int(a), int(b)).isoformat()
    except (TypeError, ValueError):
        return ""


def numbers(value):
    """Separate identifiers only at explicit delimiters. Preserve zero padding."""
    text = unicodedata.normalize("NFKC", clean(value))
    text = re.sub(r"(?i)\bKPI\s*(?:No\.?)?\s*[:#]?\s*", "", text)
    tokens = re.split(r"[,;/|\s·]+",text)
    return list(dict.fromkeys(t.lstrip("#") for t in tokens if t.lstrip("#")))


def read(cell):
    if cell is None:
        return ""
    v = cell.value
    if isinstance(v, (datetime, date)):
        return day(v)
    if isinstance(v, (float, int)) and int(v) == v:
        return str(int(v)).zfill(
            len(cell.number_format) if re.fullmatch("0+", cell.number_format) else 0
        )
    return clean(v)


aliases = {
    "no": "kpino|kpi번호|kpi#|kpiid|kpi|과제번호",
    "sheet": "sheet이름|sheet명|sheetname|sheet|시트명|시트이름|업무영역|장비명",
    "title": "kpititle|kpi제목|kpi명|과제명|제목",
    "start": "시작날짜|시작일|startdate|시작일자",
    "end": "enddate|종료일|종료날짜",
    "result": "kpiresult|결과|결과요약|kpi결과",
    "day": "date|날짜|일자|수행일|업무일|활동날짜|작성일",
    "text": "daily|활동원문|원문|업무내용|진행내용|수행내용|진행사항|업무진행사항|내용|업무이력|활동내용|작업내용",
    "author": "작성자|기록자|author",
    "owner":"담당자|담당|분석자|수행자|참여자|owner|assignee",
}


def header(ws, required):
    best = {}
    for rownum, row in enumerate(ws.iter_rows(
        max_row=min(60, ws.max_row), max_col=min(ws.max_column, 100)
    ),1):
        h = {}
        for c in row:
            v = key(c.value).replace(".", "")
            for name, options in aliases.items():
                if v in options.split("|") or (
                    name == "text" and v.startswith("진행사항(")
                ):
                    h[name] = c.column
        if required <= set(h):
            return dict(h, first=rownum + 1)
        if len(h) > len(best):
            best = h
    return {}


def mapping(ws, required, custom):
    h = header(ws, required)
    for k, v in custom.items():
        if k in aliases:
            h[k] = col(v) if isinstance(v, str) else v
        else:
            h[k] = v
    return h


def index(ws):
    # Only merged cells may inherit another cell's value.
    merged = {}
    for rng in ws.merged_cells.ranges:
        anchor = ws.cell(rng.min_row, rng.min_col)
        for r, c in rng.cells:
            merged[r, c] = anchor
    return lambda r, c: merged.get((r, c)) or ws.cell(r, c)


def workbook(blob):
    return load_workbook(io.BytesIO(blob), data_only=False, keep_links=False)


def invalid_cells(cells, warnings):
    addresses = dict.fromkeys(
        f"{c.parent.title}!{c.coordinate}" for c in cells
        if c is not None and c.data_type in ("f", "e")
    )
    for address in addresses:
        warnings.append(address + " 수식 또는 오류. 값으로 변환 후 재추출 필요")
    return bool(addresses)


def ledger(blob, config, sheets=None):
    out = defaultdict(list)
    warnings = []
    if not blob and not sheets:
        return {}, ["KPI 원장 없음. 번호가 있는 활동은 원장 확인 전 보류됩니다."]
    for ws in workbook(blob) if sheets is None else sheets:
        cfg = config.get("ledger", {}).get(ws.title, {})
        h = mapping(ws, {"no", "title", "sheet"}, cfg)
        if not all(h.get(k) for k in ("no", "title", "sheet")):
            warnings.append(ws.title + " 원장 열 매핑 필요")
            continue
        cell = index(ws)
        for r in range(h.get("first", 2), ws.max_row + 1):
            cells = {
                k: cell(r, h[k]) if h.get(k) else None
                for k in ("no", "sheet", "title", "start", "end", "result")
            }
            rec = {k: read(c) for k, c in cells.items()}
            if not any(rec.values()):
                continue
            rec["source"] = f"{ws.title}!{r}"
            invalid = invalid_cells(cells.values(), warnings)
            if invalid or not all(rec[k] for k in ("no", "sheet", "title")) or any(
                v.startswith("=") for v in rec.values()
            ):
                warnings.append(f"{rec['source']} 원장 필수값 누락 또는 수식 확인 필요")
                if rec["no"]:
                    out[rec["no"]].append(None)
                continue
            out[rec["no"]].append(rec)
    ok = {}
    for no, items in out.items():
        if len(items) == 1 and items[0]:
            ok[no] = items[0]
        else:
            warnings.append(no + " 원장 번호 충돌 또는 오류. 원장 수정 필요")
    return ok, warnings


def source_cells(ws, cfg, warnings):
    get = index(ws)
    if cfg.get("skip"):
        warnings.append(ws.title + " 설정에 의해 제외")
        return
    h = mapping(ws, {"day", "text"}, cfg)
    # Legacy A/B sheets sometimes leave the number column unlabelled.
    if (h.get("day", 1) == 1 and h.get("text", 2) == 2 and "no" not in h
            and cfg.get("layout") != "horizontal"
            and 3 not in (h.get("author"), h.get("owner"))
            and (h.get("first", 1) <= 1 or not read(ws.cell(h["first"] - 1, 3)))):
        h["no"] = 3
    if not cfg.get("layout") and any(day(ws.cell(r,1).value,2000) and read(ws.cell(r,2)) for r in range(1,min(ws.max_row,100)+1)):
        h["layout"]="vertical"
        if not h.get('first'):
            first=next(r for r in range(1,min(ws.max_row,100)+1) if day(ws.cell(r,1).value,2000) and read(ws.cell(r,2)))
            for row in ws.iter_rows(min_row=1,max_row=first-1,max_col=min(ws.max_column,50)):
                for cell in row:
                    if isinstance(cell.column,int) and cell.column>3:
                        for role in ('author','owner'):
                            if role not in cfg and key(cell.value) in aliases[role].split('|'):
                                h[role]=cell.column
    if not h.get("text") and not h.get("layout"):
        # detect a row with several date-like headings
        for r in range(1, min(ws.max_row, 20) + 1):
            cols = [
                c for c in range(1, ws.max_column + 1) if day(get(r, c).value, 2000)
            ]
            if (
                len(cols) >= 2
                and max(cols) > 2
                and len({get(r, c).coordinate for c in cols}) > 1
            ):
                h.update(
                    layout="horizontal", date_row=r, first_col=min(cols), first=r + 1
                )
                break
    if h.get("layout") == "horizontal":
        dr = h["date_row"]
        start = h.get("first_col", 2)
        if isinstance(start, str):
            start = col(start)
        for r in range(h.get("first", dr + 1), ws.max_row + 1):
            for c in range(start, ws.max_column + 1):
                yield ws.cell(r, c), get(dr, c), get(r, h.get("no", 1)), (
                    get(r, h["author"]) if h.get("author") else None
                ),get(r,h["owner"]) if h.get("owner") else None
    else:
        if not h.get("text") or not h.get("day"):
            h.setdefault('day',1)
            h.setdefault('text',2)
            if not h.get('first'):
                # Do not include preamble rows as work. Do not fill unmerged blank dates.
                first=next((r for r in range(1,ws.max_row+1)
                            if day(get(r,h['day']).value,2000)
                            and read(ws.cell(r,h['text']))),None)
                if first is None:
                    warnings.append(ws.title+" 시작 행을 찾지 못했습니다. 열과 first를 직접 지정하세요.")
                    return
                h['first']=first
            warnings.append(f"{ws.title} 헤더 미인식. 시작 {h['first']}행 · 날짜/본문/번호 열 확인 필요")
        for r in range(h.get("first",1), ws.max_row+1):
            d=get(r,h['day'])
            yield ws.cell(r, h["text"]), d, get(r, h["no"]) if h.get("no") else None, (
                get(r, h["author"]) if h.get("author") else None
            ),get(r,h["owner"]) if h.get("owner") else None


labels = {
    "현상": "status|현상|상태",
    "데이터기간": "date|data period|분석기간|데이터기간|기간",
    "Recipe": "recipes?|레시피",
    "Step": "steps?|스텝",
    "Sensor": "sensors?|센서",
    "호기": "eqp|equipment|tool|호기",
    "PM": "pm|chamber",
    "관찰": "관찰(?: 사항)?|특이 사항|발견 사항|finding|observation",
    "결과": "분석 결과|결과|검증 결과|결론|result",
    "다음": "next(?: action)?|다음(?: 할 일)?|향후 계획|추후 계획|후속 조치|계획",
    "방법": "분석 방법|method",
    "진행": "진행 사항|진행 내용|수행 내용|progress",
    "작성자": "작성자|author",
}
patterns = [
    (k, re.compile(r"^(?:" + p.replace(" ", r"\s*") + r")\s*[:：]\s*(.*)$", re.I))
    for k, p in labels.items()
]
prefix = re.compile(r"^\s*(?:(?:[→➜▶•·▪▷*]|->|[-–](?!\d|\.\d))\s*|\d+(?:\)|\.(?!\d))\s*)+")
marker = re.compile(
    r"^\s*(?:\[\s*(?:KPI?\s*(?:No\.?)?\s*[:#]?\s*|#)([\w.-]+)\s*\]"
    r"|KPI?\s*(?:No\.?)?\s*[:#]\s*([\w.-]+)|KPI?\s*(\d+)(?![\w.]))"
    r"(?=\s|[:：-]|$)\s*[:：]?\s*",
    re.I,
)
classification = re.compile(r"^\s*(\[\s*[A-Z]?\s*\])\s*", re.I)


def title_prefix(line):
    """Read classification and reference number at the start of a heading."""
    line = prefix.sub("", line).strip()
    tag = classification.match(line)
    label = re.sub(r"\s+", "", tag[1]).upper() if tag else ""
    if tag:
        line = line[tag.end():]
    matched = marker.match(line)
    if not matched:
        return line, label, ""
    number = next(value for value in matched.groups() if value)
    return line[matched.end():].strip(), label, number


heading=re.compile(r"^(?:제목|업무명|과제명|분석명|task|title|주제)\s*[:：]\s*(.+)$",re.I)
topic=re.compile(r"(?:분석(?:\s*건)?|점검|평가|검토|대응|지원|확인 작업|이슈|검증|구축|비교|개발|모니터링|회의|업무|issue|check|monitoring|maintenance|patch)(?:\s*\([^()]*\))?$",re.I)
bracket=re.compile(r"^\[([^\]]+)\]\s*$")
def split(raw):
    chunks = []
    for line in raw.splitlines():
        text=line.strip()
        numbered=re.match(r"^\d+\.\s*(?!\d)",text)
        # Do not treat decimal readings or numbered action lists as new Tasks.
        bracketed=bracket.match(text)
        separate=(title_prefix(text)[2] or heading.match(text)
                  or (bracketed and topic.search(bracketed[1]))
                  or (numbered and topic.search(text) and not re.search(r"(?:추출|데이터|상관)\s*분석$",text)))
        if not chunks or (separate and chunks[-1].strip() and people(chunks[-1])[0].strip()
                          and not marker.fullmatch(chunks[-1].strip())):
            chunks.append("")
        chunks[-1]+=line+"\n"
    return [x.strip() for x in chunks if x.strip()]


def parse(txt):
    txt,evidence,hints=people(txt)
    lines = [prefix.sub("", l).strip() for l in txt.splitlines() if l.strip()]
    category = reference = ""
    cond = {}
    fields = {}
    actions = []
    title = ""
    basis=""
    section=""
    for i, l in enumerate(lines):
        l=l.strip()
        suffix=PAREN.search(l)
        if suffix and LABEL.match(suffix[1].strip()):
            l=l[:suffix.start()].strip()
        explicit=heading.match(l)
        if not title and (i == 0 or explicit):
            candidate, category, reference = title_prefix(explicit[1] if explicit else l)
            if explicit or ((category or reference) and candidate):
                title = candidate
                basis = "명시된 제목" if explicit else "대제목에서 분류와 번호 분리"
                section = ""
                continue
            if reference and not candidate:
                continue
            l = candidate
        section_label=re.fullmatch(r"\[?(진행 사항|진행사항|수행 내용|수행내용|관찰|결과|분석 결과|향후 계획|다음 할 일)\]?",l)
        if section_label:
            word=section_label[1]
            section="결과" if "결과" in word else "다음" if word in ("향후 계획","다음 할 일") else "관찰" if word=="관찰" else "진행"
            continue
        if i==0 and bracket.fullmatch(l):
            title=bracket.fullmatch(l)[1]
            basis="대괄호 제목"
            continue
        for label, p in patterns:
            hit = p.match(l)
            if not hit:
                continue
            v = hit[1].strip()
            section=label if not v and label in ("진행","다음","관찰","결과") else ""
            if label == "진행":
                if v:
                    actions.append(v)
            elif label in ("관찰", "결과", "다음", "작성자"):
                fields[label] = (fields.get(label, "") + "\n" + v).strip()
            else:
                if label in cond:
                    v = cond[label] + " | " + v
                cond[label] = v
            break
        else:
            if section in ("관찰","결과","다음"):
                fields[section]=(fields.get(section,"")+"\n"+l).strip()
            elif i==0 and (topic.search(l) or
                (len(lines)>1 and not re.search(r"(?:완료|진행\s*중|진행|예정|시행|요청|계획|실시|확인|추출|발생|수행|중단|공유|함|함\.|다\.)$",l)
                 and any(p.match(lines[1]) for _,p in patterns))):
                title=l
                basis="첫 줄 제목 후보"
            elif re.search(r"(?:예정|계획)(?:입니다)?[.!]?$",l):
                fields["다음"] = (fields.get("다음", "") + "\n" + l).strip()
            else:
                actions.append(l)
    parsed=dict(
        evidence=evidence,name_hints=hints,title_basis=basis,
        no="",
        classification=category,
        explicit_no=reference,
        kpi_candidates=[],
        title_matching=True,
        title=title,
        conditions=cond,
        lines=actions,
        observation=fields.get("관찰", ""),
        result=fields.get("결과", ""),
        next=fields.get("다음", ""),
        author=fields.get("작성자", ""),
    )

    combine(parsed)
    return parsed

def extract_book(blob, master, config):
    """Reserve the KPI sheet even if its headers are malformed."""
    book = workbook(blob)
    embedded = [ws for ws in book if key(ws.title) == 'kpi']
    if len(embedded)>1:
        raise ValueError("KPI 시트명이 중복됩니다. 원장 한 개만 남겨 주세요.")
    separate = bool(master and master != blob)
    if separate:
        reg, warnings = ledger(master,config)
        if embedded:
            warnings.append("별도 원장을 우선 사용했습니다. 통합문서의 KPI 시트는 제외했습니다.")
    else:
        reg, warnings = ledger(None,config,embedded)
    if embedded and not separate:
        if not reg:
            warnings.append("KPI 원장에 유효한 번호가 없습니다. 헤더와 중복 번호를 확인하세요.")
        names={key(ws.title) for ws in book if ws not in embedded}
        missing=sorted({rec['sheet'] for rec in reg.values() if key(rec['sheet']) not in names})
        if missing:
            warnings.append("원장에만 있는 시트명 확인 · "+", ".join(missing))
    others=[ws for ws in book if ws not in embedded]
    rows,msg=scan(blob,reg,config,others)
    if not others:
        warnings.append("업무 시트가 없습니다.")
    return reg, rows, warnings+msg


def scan(blob, reg, config, sheets=None):
    warnings = []
    records = []
    for ws in workbook(blob) if sheets is None else sheets:
        cfg = config.get("sheets", {}).get(ws.title, {})
        if cfg.get("skip"):
            continue
        cfg={"year":config.get("year"),**cfg}
        count = 0
        for c, dc, nc, ac, oc in source_cells(ws, cfg, warnings):
            raw = clean(c.value)
            if not raw:
                continue
            count += 1
            parts = split(raw)
            if invalid_cells((c, dc, nc, ac, oc), warnings):
                continue
            for part, t in enumerate(parts, 1):
                x = parse(t)
                flags = combine(x,read(ac),read(oc))
                k = read(nc)
                if len(parts) > 1:
                    flags.append("업무 분리 확인")
                if not x["title"]:
                    flags.append("제목 확인")
                wd = day(dc.value, cfg.get("year"))
                if not wd:
                    flags.append("날짜 확인")
                if wd and not day(dc.value):
                    flags.append("설정 연도 적용")
                if weekday_mismatch(dc.value,wd): flags.append("요일 불일치 · 연도 확인")
                x.update(
                    sheet=ws.title,
                    cell=c.coordinate,
                    part=part,
                    raw=raw,
                    fragment=t,
                    flags=flags,
                    date=wd,
                    source_date=read(dc),
                    date_cell=dc.coordinate,
                    source_no=k,
                    source_author=read(ac),
                    source_owner=read(oc),
                )
                records.append(x)
        if not count:
            warnings.append(ws.title + " 본문 없음. 열과 시작 행 확인")
    annotate(records, config, reg, day)
    return records, warnings


def compare(x, prev):
    old = prev["lines"] if prev else []
    new = x["lines"]
    unchanged = []
    added = []
    changed = []
    remain = list(old)

    def root(l):
        return re.sub(
            r"(진행\s*중|완료|대기|예정|done|in progress)[.! ]*$", "", l, flags=re.I
        ).strip()

    for l in new:
        same = next((p for p in remain if key(p) == key(l)), None)
        if same is not None:
            unchanged.append(l)
            remain.remove(same)
            continue
        match = next(
            (p for p in remain if root(l) and key(root(p)) == key(root(l))), None
        )
        if match:
            changed.append(match + " → " + l)
            remain.remove(match)
        else:
            added.append(l)
    before = prev["conditions"] if prev else {}
    after = x["conditions"]
    diff = (
        [
            f"{k}: {before.get(k,'미기록')} → {after.get(k,'미기록')}"
            for k in sorted(before.keys() | after.keys())
            if before.get(k) != after.get(k)
        ]
        if prev
        else []
    )
    monitor = bool(
        re.search("monitor|daily check|모니터링|일일 점검", x["title"], re.I)
    )
    body = new if monitor else added + changed
    if monitor and not body:
        body = [x["title"]]
    if not body and not prev:
        body = [x["title"]] if x["title"] else []
    return dict(
        body="\n".join(body),
        changes=changed,
        repeat=unchanged,
        removed=remain,
        diff=diff,
        monitor=monitor,
    )
