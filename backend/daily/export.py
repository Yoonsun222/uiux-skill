"""Confirmed activities as XLSX. One row is one activity in its current version."""
from datetime import date
from io import BytesIO

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font, PatternFill

from backend.admin.activity_log import record_event
from backend.daily.conditions import ALL_FIELDS
from backend.daily.daily_records import workspace_history
from backend.daily.history_query import PAGE_SIZE, matcher, ordered_ids

LIMIT = 10000
CELL_LIMIT = 32767
CUT = " …(잘림)"
MODES = ("단일 분석", "호기 비교", "Recipe 비교", "기타 비교")
COLUMNS = (
    ("업무일", 12), ("KPI", 10), ("업무 영역", 14), ("업무", 32), ("활동 유형", 12),
    ("수행 내용", 60), ("관찰", 40), ("결과", 40), ("다음 계획", 32), ("작성자", 12), ("참여자", 20),
    ("분석 유형", 14), *((name, 16) for name in ALL_FIELDS), ("기타 조건", 24),
    ("분석 방법", 28), ("메모", 28), ("근거 자료", 36), ("출처", 24), ("버전", 8),
)


def period_rows(db, area, params):
    for field in ("start", "end"):
        if not isinstance(params.get(field), str) or date.fromisoformat(params[field]).isoformat() != params[field]:
            raise ValueError("내보낼 기간을 확인하세요.")
    if params["start"] > params["end"]:
        raise ValueError("종료일을 시작일과 같거나 이후로 선택하세요.")
    scope = {key: params[key] for key in ("start", "end", "author", "member") if params.get(key)}
    ids = ordered_ids(db, area, scope, matcher(scope) or (lambda row: True))
    check_size(len(ids))
    rows = []
    for i in range(0, len(ids), PAGE_SIZE):
        chunk = list(ids[i:i + PAGE_SIZE])
        found = {row["activity_id"]: row for row in workspace_history(db, ids=chunk, area=area)}
        rows.extend(found[key] for key in chunk if key in found)
    return rows


def kpi_rows(db, area, no):
    rows = []
    for (task,) in db.execute("SELECT id FROM task WHERE kpi_no=? ORDER BY id", (no,)).fetchall():
        rows.extend(workspace_history(db, task=task, area=area))
        check_size(len(rows))
    return sorted(rows, key=lambda row: row["work_date"], reverse=True)


def check_size(count):
    if count > LIMIT:
        raise ValueError(f"한 번에 {LIMIT:,}건까지 내보낼 수 있어요. 기간을 나눠 주세요.")


def text(value):
    value = ILLEGAL_CHARACTERS_RE.sub("", str(value or ""))
    return value if len(value) <= CELL_LIMIT else value[:CELL_LIMIT - len(CUT)] + CUT


def values(row):
    conditions = row.get("conditions") or {}
    other = ", ".join(f"{key} {value}" for key, value in conditions.items() if key not in ALL_FIELDS and value)
    mode = row.get("mode")
    source = "Daily" if row["origin"] == "Daily" else f"이관 {row.get('sheet')}!{row.get('cell')}"
    return (row.get("kpi_no"), row.get("area"), row.get("task"), row.get("kind"),
            row.get("body"), row.get("observation"), row.get("result"), row.get("next_action"),
            row.get("author"), row.get("owners"), MODES[mode] if mode is not None else "",
            *(conditions.get(name) for name in ALL_FIELDS), other,
            row.get("method"), row.get("memo"), row.get("url"), source, f"v{row['version']}")


def workbook(rows):
    book = Workbook(write_only=True)
    sheet = book.create_sheet("확정 활동")
    for index, (_, width) in enumerate(COLUMNS):
        letter = chr(65 + index) if index < 26 else "A" + chr(39 + index)
        sheet.column_dimensions[letter].width = width
    sheet.freeze_panes = "B2"
    header = []
    for name, _ in COLUMNS:
        cell = WriteOnlyCell(sheet, name)
        cell.font = Font(bold=True)
        cell.fill = PatternFill("solid", fgColor="E8EBF3")
        header.append(cell)
    sheet.append(header)
    wrap = Alignment(vertical="top", wrap_text=True)
    for row in rows:
        day = WriteOnlyCell(sheet, date.fromisoformat(row["work_date"]))
        day.number_format = "yyyy-mm-dd"
        day.alignment = wrap
        cells = [day]
        for value in values(row):
            cell = WriteOnlyCell(sheet, text(value))
            # User text that starts with "=" must never become a formula.
            cell.data_type = "s"
            cell.alignment = wrap
            cells.append(cell)
        sheet.append(cells)
    sheet.auto_filter.ref = f"A1:{letter}{len(rows) + 1}"
    stream = BytesIO()
    book.save(stream)
    return stream.getvalue()


def export(db, user, params):
    """Return the file and record who took which range and how many rows."""
    if params.get("kind") == "kpi":
        no = params.get("no")
        row = db.execute("SELECT title,area FROM kpi WHERE no=?", (no,)).fetchone() if isinstance(no, str) else None
        if not row or user["area"] not in ("*", row["area"]):
            raise PermissionError()
        rows, target = kpi_rows(db, user["area"], no), f"KPI #{no} {row['title']}"
    elif params.get("kind") == "period":
        area = params.get("filterArea") or user["area"]
        if user["area"] not in ("*",area):
            raise PermissionError()
        rows, target = period_rows(db, area, params), f"{params['start']} ~ {params['end']}"
    else:
        raise ValueError("내보낼 범위를 확인하세요.")
    if not rows:
        raise ValueError("이 범위에는 내보낼 확정 기록이 없어요.")
    data = workbook(rows)
    with db:
        record_event(db, "Excel", user["name"], "Excel 내보내기", f"{target} · {len(rows)}건")
    return data
