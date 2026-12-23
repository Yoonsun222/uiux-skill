"""Classify local service failures without recording request data."""
import errno
import json
import os
import secrets
import sqlite3
from datetime import datetime
from pathlib import Path
from zipfile import BadZipFile
from xml.etree.ElementTree import ParseError


def classify(action, exc):
    number = getattr(exc, "sqlite_errorcode", 0) & 255
    if number in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
        return 503, "DB_BUSY", "DB를 사용 중입니다. 잠시 후 다시 시도하세요."
    if number == sqlite3.SQLITE_FULL or getattr(exc, "errno", None) == errno.ENOSPC:
        return 507, "STORAGE_FULL", "디스크 여유 공간을 확보한 후 다시 시도하세요."
    if number in (sqlite3.SQLITE_CORRUPT, sqlite3.SQLITE_NOTADB):
        return 500, "DB_DAMAGED", "DB 상태를 확인하세요. 원본을 보존하고 관리자에게 문의하세요."
    if isinstance(exc, sqlite3.IntegrityError):
        return 409, "DB_CONSTRAINT", "중복 또는 연결된 데이터가 있습니다. 최신 기록을 확인하세요."
    if action == "upload" and isinstance(exc, (BadZipFile, KeyError, ParseError)):
        return 400, "INVALID_EXCEL", "Excel 파일을 열 수 없습니다. 원본을 확인하고 xlsx 사본으로 다시 시도하세요."
    if isinstance(exc, (sqlite3.Error, OSError)):
        return 500, "STORAGE_ERROR", "저장소에 접근하지 못했습니다. 파일 경로와 쓰기 권한을 확인하세요."
    if isinstance(exc, (json.JSONDecodeError, UnicodeError, KeyError)):
        return 400, "INVALID_INPUT", "입력 항목과 데이터 형식을 확인하세요."
    if isinstance(exc, ValueError):
        return 400, "VALIDATION", str(exc)
    return 500, "INTERNAL", "처리 결과를 확인하지 못했습니다. 관리자에게 오류 번호를 알려주세요."


class Incidents:
    def __init__(self, db_path):
        self.path = Path(str(db_path) + ".errors.log")

    def describe(self, action, exc):
        status, code, message = classify(action, exc)
        body = dict(error=message, code=code)
        if status >= 500:
            ref = secrets.token_hex(5)
            body.update(incident=ref, error=f"{message} (오류 번호 {ref})")
            # Only store source locations, never exception text, SQL or request bodies.
            frame = exc.__traceback__
            while frame and frame.tb_next:
                frame = frame.tb_next
            source = (f"{Path(frame.tb_frame.f_code.co_filename).name}:{frame.tb_lineno}"
                      if frame else None)
            entry = dict(time=datetime.now().isoformat(timespec="seconds"), incident=ref,
                         action=action, code=code, kind=type(exc).__name__, source=source)
            try:
                if self.path.exists() and self.path.stat().st_size >= 1024 * 1024:
                    os.replace(self.path, str(self.path)+".1")
                with self.path.open("a", encoding="utf8") as stream:
                    stream.write(json.dumps(entry, ensure_ascii=False)+"\n")
            except OSError:
                # A full disk can also prevent error logging.
                pass
        return status, body
