"""Daily A/B snapshots and compatibility with older flat Excel and Daily values."""
import re

FIELDS = ("호기", "Recipe", "PM", "Step", "Sensor")
DEFAULT_FIELDS = FIELDS + ("설비 분류", "설비명", "Layer")
ALL_FIELDS = DEFAULT_FIELDS + ("분석 대상 기간", "설비 상태")
DIMENSIONS = dict(zip(("unit","recipe","pm","step","sensor","category","equipment","layer",
                       "period","equipmentStatus"), ALL_FIELDS))


def validate_defaults(values):
    if not isinstance(values, dict) or any(
        k not in DEFAULT_FIELDS or not isinstance(v, str) or len(v) > 200 for k,v in values.items()
    ):
        raise ValueError("기본 조건은 항목별로 200자까지 입력하세요.")
    return {k:v.strip() for k,v in values.items() if v.strip()}


COMPARABLE = {1: {"호기"}, 2: {"Recipe"}, 3: set(FIELDS[:-1])}


def record_conditions(row):
    mode = row.get("mode")
    if mode is not None and (type(mode) is not int or mode not in range(4)):
        raise ValueError("분석 유형을 확인하세요.")
    if "condition_sets" not in row:
        flat = row.get("conditions", {})
        if not isinstance(flat, dict) or any(not isinstance(v, str) for v in flat.values()):
            raise ValueError("분석 조건을 확인하세요.")
        return dict(mode=mode, conditions=flat)

    sets = row["condition_sets"]
    if mode is None or not isinstance(sets, list) or len(sets) != (2 if mode else 1):
        raise ValueError("분석 유형과 대상 수를 확인하세요.")
    for item in sets:
        if (not isinstance(item, dict) or not set(FIELDS) <= item.keys() <= set(ALL_FIELDS)
                or any(not isinstance(v, str) for v in item.values())):
            raise ValueError("분석 조건을 확인하세요.")
    a, b = sets[0], sets[-1]
    if a.keys() != b.keys():
        raise ValueError("비교 항목을 확인하세요.")
    if mode:
        changed = {key for key in a if a[key] != b[key]}
        if (not changed <= COMPARABLE[mode]
                or any(not a[k].strip() or not b[k].strip() for k in changed)
                or not any(a[k].lower() != b[k].lower() for k in changed)):
            raise ValueError("비교할 항목에 서로 다른 A와 B 값을 입력하세요.")
    flat = {k: a[k] if a[k] == b[k] else a[k] + " / " + b[k] for k in a if a[k].strip()}
    if not flat:
        return dict(mode=None, conditions={})
    if "conditions" in row and row["conditions"] != flat:
        raise ValueError("분석 조건과 비교 대상이 일치하지 않습니다.")
    return dict(mode=mode, condition_sets=sets, conditions=flat)


def matches_dimension(row, key, query):
    sets = row.get("condition_sets")
    if sets:
        values = [item.get(key, "").strip().lower() for item in sets]
        if query in values:
            return True
        if key in ("Step","호기","Sensor"):
            values = [part.strip() for v in values for part in v.split(",")]
    else:
        raw = str(row.get("conditions", {}).get(key, "")).strip().lower()
        if query == raw:
            return True
        values = [v.strip() for v in re.split("[,/]", raw)]
    return all(t.strip() in values for t in query.split(","))
