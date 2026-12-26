"""Single-process HTTPS entry point. Never run separate database workers."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from email.message import Message
from io import BytesIO
from ipaddress import IPv4Address, IPv4Network
import re
import json
from pathlib import Path

NETWORKS = tuple(map(IPv4Network, ("127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))
MAX_BODY = 80 * 1024**2


def configure(args):
    config = json.loads(args.team_config.read_text(encoding="utf-8-sig"))
    required = {"host","bind","cert","key"}
    if (not isinstance(config, dict) or set(config) - required - {"port","db"}
            or not all(isinstance(config.get(k), str) and config[k].strip() for k in required)
            or ("db" in config and not isinstance(config["db"], str))):
        raise ValueError("team.example.json의 설정 항목과 경로를 확인하세요.")
    args.team_host, args.bind = config["host"], config["bind"]
    args.port = config.get("port",8443)
    if type(args.port) is not int or not 1 <= args.port <= 65535:
        raise ValueError("팀 서버 포트를 확인하세요.")
    for name in ("cert","key","db"):
        if name in config:
            setattr(args,name,(args.team_config.resolve().parent / Path(config[name])).resolve())


def authority(args):
    if args.demo or not all((args.team_host, args.bind, args.cert, args.key)):
        raise ValueError("팀 모드에는 --team-host, --bind, --cert, --key가 필요합니다. --demo는 제외하세요.")
    ip = IPv4Address(args.bind)
    if not any(ip in net for net in NETWORKS):
        raise ValueError("사내망 IPv4 또는 테스트용 127.0.0.1을 지정하세요.")
    name = args.team_host.lower()
    if len(name) > 253 or not all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
                                  for label in name.split(".")):
        raise ValueError("접속 주소에서 프로토콜, 포트와 경로를 제외하세요.")
    if not 1 <= args.port <= 65535:
        raise ValueError("포트 번호를 확인하세요.")
    return name if args.port == 443 else f"{name}:{args.port}"


class TeamApp:
    def __init__(self, workspace, worker):
        self.workspace = workspace
        self.worker = worker
        self.login_slots = asyncio.Semaphore(4)
        self.uploads = asyncio.Semaphore(2)
        self.small_requests = asyncio.Semaphore(16)

    async def run_db(self, func, *args):
        return await asyncio.get_running_loop().run_in_executor(self.worker, func, *args)

    async def login_digest(self, body):
        # The client never supplies the digest. Only CPU work leaves the DB queue.
        from backend.admin.accounts import password_hash
        try:
            data = json.loads(body.getvalue())
            if data.get("action") != "login":
                return None
            async with self.login_slots:
                salt = await self.run_db(self.workspace.accounts.login_salt, data)
                return await asyncio.to_thread(password_hash, data["password"], salt)
        except (ValueError, KeyError, AttributeError, TypeError):
            # Normal request validation returns the same error as local mode.
            return None

    async def poll(self):
        while True:
            await self.run_db(self.workspace.service_actions)
            await asyncio.sleep(1)

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            await receive()
            timer = asyncio.create_task(self.poll())
            await send({"type":"lifespan.startup.complete"})
            await receive()
            timer.cancel()
            with suppress(asyncio.CancelledError):
                await timer
            await send({"type":"lifespan.shutdown.complete"})
            return

        async def reject(status):
            await send({"type":"http.response.start","status":status,"headers":[]})
            await send({"type":"http.response.body","body":b"{}"})

        headers = Message()
        for key, value in scope["headers"]:
            headers[key.decode("ascii")] = value.decode("latin1")
        method = scope["method"]
        if method not in ("GET", "POST"):
            return await reject(405)
        post = method == "POST"
        if (scope["scheme"] != "https" or headers.get_all("Host") != [self.workspace.host]
                or (post and headers.get_all("Origin") != [self.workspace.origin])):
            return await reject(403)
        path = scope["raw_path"].decode("ascii")
        if scope["query_string"]:
            path += "?" + scope["query_string"].decode("ascii")
        if path in ("/", "/team", "/team/") and not post:
            await send({"type":"http.response.start","status":303,
                        "headers":[(b"location", b"/team/workspace")]})
            return await send({"type":"http.response.body","body":b""})
        if not re.fullmatch(r"/team/(?:[\w.-]+/)?[\w.-]*", scope["path"]):
            return await reject(404)
        body = BytesIO()
        if post:
            size = headers.get("Content-Length", "")
            if not size.isdecimal() or len(size)>10:
                return await reject(411)
            if int(size) > (1024**2 if scope["path"] == "/team/account" else MAX_BODY):
                return await reject(413)
            if self.uploads.locked() and int(size)>1024**2:
                return await reject(503)
            try:
                async with self.uploads if int(size)>1024**2 else self.small_requests:
                    while True:
                        chunk = await asyncio.wait_for(receive(), timeout=30)
                        if chunk["type"] == "http.disconnect":
                            return
                        body.write(chunk["body"])
                        if body.tell() > int(size):
                            return await reject(413)
                        if not chunk["more_body"]:
                            break
                    if body.tell() != int(size):
                        return await reject(400)
                    body.seek(0)
                    digest = await self.login_digest(body) if scope["path"] == "/team/account" else None
                    response = await self.run_db(self.workspace.request, path, headers, body, True, digest)
            except asyncio.TimeoutError:
                return await reject(408)
        else:
            response = await self.run_db(self.workspace.request, path, headers, body, False)
        status, fields, content = response
        await send({"type":"http.response.start","status":status,
                    "headers":[(k.lower().encode(), v.encode("latin1")) for k,v in fields.items()]})
        await send({"type":"http.response.body","body":content})


def serve(path, args, factory):
    import uvicorn
    args.port = args.port or 8443
    host = authority(args)
    if not path.is_file():
        raise ValueError("팀 DB가 없습니다. 서버에서 최초 관리자 등록과 DB 경로를 확인하세요.")
    if not args.cert.is_file() or not args.key.is_file():
        raise ValueError("인증서 또는 개인키 파일을 찾지 못했습니다.")
    with ThreadPoolExecutor(max_workers=1, thread_name_prefix="workspace") as worker:
        workspace = worker.submit(factory, path, args, host).result()
        try:
            print("팀 접속 주소:", workspace.origin + "/team/workspace", flush=True)
            uvicorn.run(TeamApp(workspace,worker), host=args.bind, port=args.port,
                        ssl_keyfile=str(args.key), ssl_certfile=str(args.cert),
                        proxy_headers=False, access_log=False, server_header=False,
                        workers=1, interface="asgi3", ws="none", lifespan="on",
                        limit_concurrency=512, timeout_keep_alive=5)
        finally:
            worker.submit(workspace.close).result()
