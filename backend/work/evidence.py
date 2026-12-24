"""Binary evidence. Bind uploads to a visible record in the same transaction as creation."""
import base64
import hashlib
from backend.admin.activity_log import record_event
from backend.work.profiles import require_active

EVIDENCE_SCHEMA = """
CREATE TABLE IF NOT EXISTS evidence(
 id INTEGER PRIMARY KEY, kind TEXT NOT NULL, ref TEXT NOT NULL, name TEXT NOT NULL,
 author TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP, content BLOB NOT NULL)
"""


FILE_META_SCHEMA = """
CREATE TABLE IF NOT EXISTS evidence_meta(
 file_id INTEGER PRIMARY KEY REFERENCES evidence(id) ON DELETE CASCADE,
 series INTEGER NOT NULL, version INTEGER NOT NULL, category TEXT NOT NULL,
 UNIQUE(series,version))
"""


def decode_files(files):
    if not isinstance(files, list):
        raise ValueError("첨부 목록을 확인하세요.")
    size = 0
    for file in files:
        if not isinstance(file, dict):
            raise ValueError("첨부 형식을 확인하세요.")
        name = file.get("name")
        if (not isinstance(name, str) or not 0 < len(name) <= 200 or name in (".", "..")
                or any(ord(c) < 32 or c in "/\\:" for c in name) or not isinstance(file.get("data"), str)):
            raise ValueError("첨부 파일 이름과 내용을 확인하세요.")
        content = base64.b64decode(file["data"], validate=True)
        size += len(content)
        if not content or size > 10 * 1024**2:
            raise ValueError("빈 파일은 제외하고 합계 10MB까지 첨부하세요.")
        yield name, content


def file_manifest(files):
    return [dict(name=name, size=len(content), digest=hashlib.sha256(content).hexdigest())
            for name, content in decode_files(files)]


def add_files(db, kind, ref, files, actor):
    for file,(name,content) in zip(files,decode_files(files),strict=True):
        parent = file.get("parent")
        category = file.get("category","근거 자료")
        if category not in ("근거 자료","중간보고서","최종보고서","Input Sheet"):
            raise ValueError("자료 구분을 확인하세요.")
        if (kind != "kpi" and category in ("최종보고서","Input Sheet")) or (kind == "activity" and category!="근거 자료"):
            raise ValueError("해당 자료는 KPI에 연결하세요.")
        if parent is not None:
            previous = db.execute(
                "SELECT COALESCE(m.series,e.id),COALESCE(m.category,'근거 자료') FROM evidence e "
                "LEFT JOIN evidence_meta m ON m.file_id=e.id WHERE e.id=? AND e.kind=? AND e.ref=? AND e.name=?",
                (parent,kind,str(ref),name)).fetchone()
            if not previous:
                raise ValueError("이전 버전과 파일 이름, 소속을 확인하세요.")
            series,category = previous
            version = db.execute("SELECT COALESCE(MAX(version),1)+1 FROM evidence_meta WHERE series=?",(series,)).fetchone()[0]
        added = db.execute("INSERT INTO evidence(kind,ref,name,author,content) VALUES(?,?,?,?,?)",
                   (kind, str(ref), name, actor, content))
        if parent is None:
            series, version = added.lastrowid, 1
        db.execute("INSERT INTO evidence_meta VALUES(?,?,?,?)",(added.lastrowid,series,version,category))
        record_event(db,"Daily" if kind == "activity" else "KPI" if kind == "kpi" else "업무",
                     actor,"파일 첨부", f"{kind} #{ref} · {name}")


def access(accounts, user, kind, ref, write=False):
    db = accounts.db
    if kind == "activity" and not write:
        accounts.record(user, int(ref))
        return
    if kind not in ("task", "kpi"):
        raise PermissionError()
    accounts.visible(user, kind, ref)
    if kind == "task":
        row = db.execute("SELECT t.kpi_no,t.status,k.closed_on FROM task t LEFT JOIN kpi k ON k.no=t.kpi_no WHERE t.id=?", (ref,)).fetchone()
        require_active(db, row[0], int(ref))
        allowed = int(ref) in accounts.members(user) and row[1] != "완료" and not row[2]
    else:
        require_active(db, ref)
        row = db.execute("SELECT assignee,closed_on FROM kpi WHERE no=?", (ref,)).fetchone()
        allowed = not row[1] and (user["role"] == "관리자" or row[0] == user["name"])
    if write and (not allowed or user["role"] == "조회자"):
        raise PermissionError()


def evidence(accounts, user, data):
    db = accounts.db
    if "id" in data:
        row = db.execute("SELECT kind,ref,name FROM evidence WHERE id=?", (data["id"],)).fetchone()
        if not row:
            raise ValueError("파일이 없습니다.")
        access(accounts,user,row[0],row[1])
        content = db.execute("SELECT content FROM evidence WHERE id=?", (data["id"],)).fetchone()[0]
        return dict(name=row[2], data=base64.b64encode(content).decode("ascii"))
    kind, ref = data["kind"], str(data["ref"])
    access(accounts,user,kind,ref,"files" in data)
    if "files" in data:
        with db:
            add_files(db,kind,ref,data["files"],user["name"])
    return [dict(row) for row in db.execute(
        "SELECT e.id,name,author,created,length(content) AS size,COALESCE(m.category,'근거 자료') AS category,"
        "COALESCE(m.series,e.id) AS series,COALESCE(m.version,1) AS version FROM evidence e "
        "LEFT JOIN evidence_meta m ON m.file_id=e.id WHERE kind=? AND ref=? ORDER BY e.id DESC", (kind,ref))]


def input_sheet(file):
    """Read labels and adjacent values, without executing formulas or importing data."""
    from io import BytesIO
    from zipfile import ZipFile
    from openpyxl import load_workbook
    from backend.daily.conditions import DEFAULT_FIELDS
    name, content = next(decode_files([file]))
    if not name.lower().endswith((".xlsx",".xlsm")):
        raise ValueError("Excel 파일을 선택하세요.")
    labels = {field.casefold():"default_"+field for field in DEFAULT_FIELDS}
    labels.update({"요청 배경":"description", "과제 목표":"description", "요청 배경 및 과제 목표":"description",
                   "kpi 제목":"title", "과제 제목":"title", "장비":"default_호기"})
    stream = BytesIO(content)
    with ZipFile(stream) as archive:
        if sum(entry.file_size for entry in archive.infolist()) > 64*1024**2:
            raise ValueError("압축 해제 크기가 너무 큽니다.")
    book = load_workbook(stream,read_only=True,data_only=True,keep_links=False)
    try:
        choices = []
        for sheet in book.worksheets[:10]:
            for row in sheet.iter_rows(max_row=500,max_col=32):
                for left,right in zip(row,row[1:]):
                    label = str(left.value or "").strip().rstrip(":：").strip()
                    key = labels.get(label.casefold())
                    if key and right.value is not None and str(right.value).strip():
                        choices.append(dict(key=key,label=label,value=str(right.value).strip(),
                                            source=sheet.title+"!"+right.coordinate))
                        if len(choices)>=100:
                            return choices
        return choices
    finally:
        book.close()
