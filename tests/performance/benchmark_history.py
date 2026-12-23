"""Time scheduled poll and history requests against a disposable synthetic DB."""
import secrets
import sys
import tempfile
from contextlib import closing
from pathlib import Path
from statistics import median
from time import perf_counter

from benchmark_seed import seed
from backend.admin.backups import Backups, BackupSchedule
from backend.database.connection import connect
from backend.daily import history_query


def measure(n):
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "sample.sqlite3"
        seed(path, n, secrets.token_hex(20))
        with closing(connect(path)) as db:
            schedule = BackupSchedule(Backups(db, path), 18)
            start = perf_counter()
            schedule.poll()
            dispatched = perf_counter()
            history_query.history_page(db, "*", {})
            first = perf_counter()
            if hasattr(schedule, "close"):
                schedule.close()
            assert schedule.completed and not schedule.error, schedule.error
            print("poll / first page since poll / both finished (ms)",
                  *[round((end-start)*1000, 2) for end in (dispatched, first, perf_counter())])
            search = history_query.HistorySearch(db).page if hasattr(history_query, "HistorySearch") else (
                lambda area, params: history_query.history_page(db, area, params))
            for params, count in [({"q": "RF"}, n), ({"recipe": "R42"}, n//100),
                                  ({"q": "샘플-000109"}, 1)]:
                times = []
                for page in [1, 1, 2, 1]:
                    start = perf_counter()
                    result = search("*", dict(params, page=page))
                    times.append(round((perf_counter()-start)*1000, 2))
                    assert result["total"] == count
                print(params, "first / median repeat (ms)", times[0], median(times[1:]))


if __name__ == "__main__":
    measure(int(sys.argv[1]) if len(sys.argv)>1 else 100000)
