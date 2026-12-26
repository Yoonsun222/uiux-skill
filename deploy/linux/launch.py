"""Interactive local-only bootstrap and TLS health probe for the Linux image."""
import getpass
import http.client
from pathlib import Path
import socket
import ssl
import sys
from types import SimpleNamespace

from backend.admin.accounts import Accounts
from backend.database.connection import connect
from backend.run import lock_database
from backend.team_server import configure, authority


def options():
    args = SimpleNamespace(team_config=Path('/config/team.json'), demo=False)
    configure(args)
    return args, authority(args)


def status(args, host):
    ctx = ssl.create_default_context(cafile=str(args.cert))
    ctx.verify_flags |= ssl.VERIFY_X509_PARTIAL_CHAIN
    with socket.create_connection((args.bind,args.port),timeout=8) as sock:
        with ctx.wrap_socket(sock,server_hostname=args.team_host) as tls:
            tls.sendall(f"GET /team/workspace HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n".encode())
            reply = http.client.HTTPResponse(tls)
            reply.begin()
            if reply.status!=200 or b'window.dfSession=' not in reply.read():
                raise SystemExit("팀 서버 로그인 화면을 확인하지 못했습니다.")
    print(f"HTTPS OK   https://{host}/team/workspace")


def setup(args):
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(args.cert,args.key,password=lambda:"")
    with lock_database(args.db):
        db = connect(args.db)
        try:
            accounts = Accounts(db)
            if accounts.setup():
                login = input("관리자 로그인 ID (영문 소문자, 숫자 등) > ").strip()
                name = input("관리자 표시 이름 > ").strip()
                password = getpass.getpass("관리자 비밀번호 (12자 이상) > ")
                if password != getpass.getpass("비밀번호 확인 > "):
                    raise SystemExit("비밀번호가 일치하지 않습니다.")
                accounts.manage(None,dict(action="setup",name=name,login=login,password=password))
            else:
                print("기존 DB와 계정을 유지합니다.")
        finally:
            db.close()


if __name__ == "__main__":
    args, host = options()
    if sys.argv[1:] == ["status"]:
        status(args,host)
    elif sys.argv[1:] == ["init"]:
        setup(args)
    else:
        raise SystemExit("init 또는 status를 선택하세요.")
