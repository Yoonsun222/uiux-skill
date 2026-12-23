"""Shared workspace paths for server, importer and launcher."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def default_db(demo=False, *, root=ROOT):
    name = "demo.sqlite3" if demo else "deepflow.sqlite3"
    current = root / "data" / name
    legacy = root / "src" / "dailyImporter" / name
    if legacy.is_file():
        if current.exists():
            raise SystemExit(f"DB가 두 곳에 있습니다. --db로 선택하세요.\n{legacy}\n{current}")
        # Keep the DB together with its journal, WAL and verified backups.
        return legacy
    current.parent.mkdir(exist_ok=True)
    return current
