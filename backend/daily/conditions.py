"""Daily comparison snapshots and compatibility with older flat Excel and Daily values."""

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


MAX_TARGETS = 8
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
    if mode is None or not isinstance(sets, list) or not (
            2 <= len(sets) <= MAX_TARGETS if mode else len(sets) == 1):
        raise ValueError("분석 유형과 대상 수를 확인하세요.")
    for item in sets:
        if (not isinstance(item, dict) or not set(FIELDS) <= item.keys() <= set(ALL_FIELDS)
                or any(not isinstance(v, str) for v in item.values())):
            raise ValueError("분석 조건을 확인하세요.")
    a = sets[0]
    if any(item.keys() != a.keys() for item in sets):
        raise ValueError("비교 항목을 확인하세요.")
    if mode:
        changed = {key for key in a if any(item[key] != a[key] for item in sets)}
        distinct = {tuple(item[key].lower() for key in sorted(changed)) for item in sets}
        if (not changed <= COMPARABLE[mode]
                or any(not item[key].strip() for item in sets for key in changed)
                or len(distinct) != len(sets)):
            raise ValueError("비교할 항목에 대상마다 서로 다른 값을 입력하세요.")
    # Keep the target order and list a repeated value once.
    flat = {k: " / ".join(dict.fromkeys(item[k] for item in sets)) for k in a if a[k].strip()}
    if not flat:
        return dict(mode=None, conditions={})
    if "conditions" in row and row["conditions"] != flat:
        raise ValueError("분석 조건과 비교 대상이 일치하지 않습니다.")
    return dict(mode=mode, condition_sets=sets, conditions=flat)


def matches_dimension(row, key, terms):
    """Each fragment must occur within one value, never across two targets."""
    sets = row.get("condition_sets") or [row.get("conditions", {})]
    values = [str(item.get(key) or "").lower() for item in sets]
    return all(any(term in value for value in values) for term in terms)
