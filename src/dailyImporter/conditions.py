"""Daily A/B snapshots and compatibility with older flat Excel and Daily values."""
import re

FIELDS = ("호기", "Recipe", "PM", "Step", "Sensor")
DIMENSIONS = {"unit": "호기", "recipe": "Recipe", "step": "Step", "sensor": "Sensor"}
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
        if (not isinstance(item, dict) or item.keys() != set(FIELDS)
                or any(not isinstance(v, str) or not v.strip() for v in item.values())):
            raise ValueError("각 대상의 분석 조건을 모두 입력하세요.")
    a, b = sets[0], sets[-1]
    if mode:
        changed = {key for key in FIELDS if a[key] != b[key]}
        if not changed <= COMPARABLE[mode] or not any(a[k].lower() != b[k].lower() for k in changed):
            raise ValueError("비교 대상의 차이를 확인하세요.")
    # Flat values remain available to existing clients, exports and full-text search.
    flat = {k: a[k] if a[k] == b[k] else a[k] + " / " + b[k] for k in FIELDS}
    if "conditions" in row and row["conditions"] != flat:
        raise ValueError("분석 조건과 비교 대상이 일치하지 않습니다.")
    return dict(mode=mode, condition_sets=sets, conditions=flat)


def matches_dimension(row, key, query):
    sets = row.get("condition_sets")
    if sets:
        values = [item[key].strip().lower() for item in sets]
        if query in values:
            return True
        if key == "Step":
            values = [part.strip() for v in values for part in v.split(",")]
    else:
        raw = str(row.get("conditions", {}).get(key, "")).strip().lower()
        if query == raw:
            return True
        values = [v.strip() for v in re.split("[,/]", raw)]
    return all(t.strip() in values for t in query.split(","))
