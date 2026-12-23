"""Create a fresh synthetic DB only. Never open an existing database."""
import sys
from contextlib import closing
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src" / "dailyImporter"))
from admin.accounts import Accounts
from work.database import connect, dump


def seed(path, n, password):
    assert n in (1000, 100000)
    path.touch(exist_ok=False)
    with closing(connect(path)) as db, db:
        auth = Accounts(db)
        auth.manage(None, dict(action="setup", name="담당01", login="benchmark", password=password))
        db.executemany("""INSERT INTO account(login,name,role,area,temporary,password,active)
            VALUES(?,?,'작성자','R',0,'',0)""",
            [(f"user{i}", f"담당{i:02}") for i in range(2, 51)])
        db.executemany("INSERT INTO kpi(no,area,title,assignee) VALUES(?,'R',?,?)",
                       [(str(i), f"공정 개선 {i}", f"담당{i%50+1:02}") for i in range(n//100)])
        db.executemany("""INSERT INTO task(id,area,kpi_no,title,assignee,status)
            VALUES(?,'R',?,?,?,'진행 중')""",
            [(i+1, str(i//10), f"설비 점검 {i+1}", f"담당{i%50+1:02}") for i in range(n//10)])
        db.executemany("INSERT INTO task_member(account_id,task_id) VALUES(?,?)",
                       [(i%50+1, i+1) for i in range(n//10)])
        today = date.today()
        def records():
            for i in range(n):
                task = i % (n//10) + 1
                actor = f"담당{i%50+1:02}"
                payload = dict(task=f"설비 점검 {task}", body=f"RF 전압 분석 샘플-{i:06}",
                               result="점검 완료", author=actor, owners=actor, kind="분석",
                               method="비교", memo="", url="", next_action="추이 확인", mode=0,
                               conditions={"Step":str(i%20), "Recipe":f"R{i%100}", "Sensor":"RF Power"})
                yield f"seed-{i}", (today-timedelta(days=i%1461)).isoformat(), task, dump(payload)
        db.executemany("""INSERT INTO workspace_record(draft_id,work_date,task_id,payload)
                          VALUES(?,?,?,?)""", records())
        for table, count in (("account",50), ("kpi",n//100), ("task",n//10), ("workspace_record",n)):
            assert db.execute(f"SELECT count(*) FROM {table}").fetchone()[0] == count
        assert not db.execute("PRAGMA foreign_key_check").fetchone()


if __name__ == "__main__":
    seed(Path(sys.argv[1]), int(sys.argv[2]), sys.stdin.read())
