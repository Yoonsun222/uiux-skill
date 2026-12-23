"""In-memory synthetic fixtures, never use company data here."""

from openpyxl import Workbook
from datetime import date
from io import BytesIO


def encode(w):
    b = BytesIO()
    w.save(b)
    return b.getvalue()


def sample(combined=False):
    m = Workbook()
    s = m.active
    s.title = "KPI"
    s.append(
        ["KPI No.", "Sheet", "Start Date", "KPI Title", "End Date", "KPI Result"]
    )
    for n, sh, t in [
        ("041", "장비A", "전압 이상 분석"),
        ("42", "관제", "일일 점검"),
        ("43", "장비A", "온도 분석"),
    ]:
        s.append([n, sh, date(2026, 11, 1), t, None, None])
    w = Workbook()
    s = w.active
    s.title = "장비A"
    s.append(["일자", "업무 내용", "KPI No.", "작성자"])
    base = "1. RF 영향 분석\n→ Status : Spec Out\n→ Date : 2026-08-01~2026-11-11\n→ Recipe : A\n→ Step : 10,15{}\n→ Sensors : RF Power\n→ 진행 사항 :\n1) 추출 완료\n2) 상관분석 {}"
    s.append(
        [
            date(2026, 12, 18),
            base.format(",19", "완료") + "\n3) 결과 공유 예정",
            "041",
            "A",
        ]
    )
    s.append([None, "온도 분석\n- 이상 구간 확인", "43", "B"])
    s.merge_cells("A2:A3")
    s.append([date(2026, 12, 16), base.format("", "진행 중"), "041", "A"])
    s.append(["11/18", "RF 영향 분석\n- 추가 검토", "041", None])
    s.append(
        [
            "2026-12-19",
            "[KPI 041] RF 영향 분석\n- 결과 공유 완료\n[KPI 43] 온도 분석\n- 추가 관찰",
            None,
            "A",
        ]
    )
    s = w.create_sheet("관제")
    s.append(["KPI No.", date(2026, 12, 17), date(2026, 12, 18)])
    s.append(["42", "Daily Check\n정상", "Daily Check\n정상"])
    for sh, no in [("Infra", None), ("장비B", "041")]:
        s = w.create_sheet(sh)
        s.append(["날짜", "내용", "KPI No."])
        s.append(["2026-12-18", "서버 점검\n패치 완료", no])
    if combined:
        k = w.create_sheet('KPI',0)
        for row in m.active.values:k.append(row)
        k.append(['44','Development',date(2026,11,1),'개발 검토',None,None])
        dev=w.create_sheet('Development',1)
        dev.append(['날짜','업무 내용','KPI No.'])
        dev.append(['2026-12-18','기능 개발\n검증 완료','44'])
        return encode(w), b''
    return encode(w), encode(m)

def mixed():
    from openpyxl import load_workbook
    w=load_workbook(BytesIO(sample(combined=True)[0]))
    w['장비A'].insert_rows(9)
    w['장비A'].append(['11/18(수)','공통 분석\n결과 비교 완료','041\n43','A'])
    w['Development'].insert_rows(1,6)
    w['Infra'].insert_rows(1,3)
    return encode(w), b''

def varied():
    from openpyxl import load_workbook
    w=load_workbook(BytesIO(mixed()[0]))
    sh=w['장비A']
    sh.append(['2026-12-20','1. RF Power 검증 (김연구, 이실험)\n→ Step : 10, 15\n1) 데이터 추출 완료','041','최기록'])
    sh.append(['2026-12-21','[RF 분석]\n담당자 : 박가상\n진행 사항\n분석 진행\n향후 계획: 결과 공유','041','최기록'])
    sh.append(['2026-12-21','고객사 요청으로 데이터 추출 및 분석 진행\n추가 자료 요청 예정','041',None])
    return encode(w), b''
