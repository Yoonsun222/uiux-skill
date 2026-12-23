"""Batch staging and JSONL exchange for Python jobs."""

import argparse, json
from pathlib import Path
from backend.paths import default_db
from backend.database.store import connect, upload, preview, dump


def main():
    a = argparse.ArgumentParser(
        description="Daily Excel → SQLite 검토 대기 또는 확정 Daily 조회"
    )
    a.add_argument("--db", type=Path)
    a.add_argument("--daily", type=Path)
    a.add_argument("--kpi", type=Path)
    a.add_argument("--config", type=Path)
    a.add_argument("--output", type=Path, help="새 JSONL 파일 경로")
    a.add_argument("--approved", action="store_true", help="DB의 전체 확정 활동을 출력")
    args = a.parse_args()
    args.db = args.db or default_db()
    if args.approved and args.daily:
        a.error("별도 실행하세요.")
    if not args.approved and not args.daily:
        a.error("--daily를 지정하세요.")
    if args.approved and not Path(args.db).is_file():
        a.error("DB 경로를 확인하세요.")
    db = connect(args.db)
    if args.approved:
        rows = []
        for row in db.execute("select * from daily_people order by work_date,activity_id"):
            item = dict(row)
            item["conditions"] = json.loads(item["conditions"])
            rows.append(item)
    else:
        batch = upload(
            db,
            args.daily.name,
            args.daily.read_bytes(),
            args.kpi.read_bytes() if args.kpi else b"",
            (
                json.loads(args.config.read_text(encoding="utf-8-sig"))
                if args.config
                else {}
            ),
        )
        report = preview(db, batch)
        print("배치", batch, *report["warnings"], sep="\n")
        rows = report["rows"]
    if args.output:
        with args.output.open("x", encoding="utf-8") as fp:
            for r in rows:
                fp.write(dump(r) + "\n")
    print("확정 활동" if args.approved else "배치 후보(처리분 포함)", len(rows))
    db.close()


if __name__ == "__main__":
    main()
