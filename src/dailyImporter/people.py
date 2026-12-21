"""Person fields are not proof of authorship. Retain evidence separately."""
import re

ROLE = r"담당자?|분석자|수행자|참여자|담당 인원|담당 엔지니어|owner|assignee|작성자|기록자|author"
LABEL = re.compile(r"^(?:\[("+ROLE+r")\]\s*[:：]?|("+ROLE+r")\s*[:：=])\s*(.+)$",re.I)
PAREN = re.compile(r"[（(]([^()（）]+)[)）]\s*$")
def names(text):
    return list(dict.fromkeys(s.strip() for s in re.split(r"[,，、;；/\n·&]+",text) if s.strip()))

def people(txt):
    evidence=[]
    stripped=[]
    hints=[]
    for raw in txt.splitlines():
        value=re.sub(r"^\s*(?:[-•→▶]|->)?\s*","",raw)
        m=LABEL.match(value)
        if m:
            tag=(m[1] or m[2]).lower()
            evidence.append(('작성자' if tag in ('작성자','기록자','author') else '담당자',m[3].strip()))
            continue
        if not raw.strip():continue
        # Parentheses without a label always need human review.
        for match in re.finditer(r"[（(]([^()（）]+)[)）]",raw):
            sub=LABEL.match(match[1].strip())
            if sub:
                tag=(sub[1] or sub[2]).lower()
                evidence.append(('작성자' if tag in ('작성자','기록자','author') else '담당자',sub[3].strip()))
            elif all(re.fullmatch(r"[가-힣]{2,4}(?:\s*(?:님|대리|사원|선임|책임|매니저))?",n)
                     and n not in ('완료','예정','보류','진행중','확인','검토','이상','정상','재분석','분석','추가','요청','비교','결과','공정','변경','장비')
                     for n in names(match[1])) and names(match[1]):
                hints.extend(names(match[1]))
        stripped.append(raw)
    return '\n'.join(stripped),evidence,list(dict.fromkeys(hints))

def combine(row, author='', owner=''):
    evidence=list(row.get('evidence',[]))
    if author:evidence.append(('작성자',author))
    if owner:evidence.append(('담당자',owner))
    row['owner']=' · '.join(dict.fromkeys(n for k,v in evidence if k=='담당자' for n in names(v)))
    authors=list(dict.fromkeys(v for k,v in evidence if k=='작성자'))
    row['author']=authors[0] if len(authors)==1 else ''
    row['person_notes']=[k+' 표기 · '+v for k,v in evidence]
    if row.get('name_hints'):
        row['person_notes'].append('괄호 속 후보 · '+', '.join(row['name_hints']))
    flags=[]
    if len(authors)>1:flags.append('작성자 표기 충돌')
    if len({v for k,v in evidence if k=='담당자'})>1:flags.append('담당자 여러 위치 확인')
    if row.get('name_hints'):flags.append('괄호 후보 확인')
    return flags
