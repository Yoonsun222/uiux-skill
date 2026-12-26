"""Exercise 50 independent sessions against a temporary loopback server only."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from http.client import HTTPSConnection
import json
import math
from pathlib import Path
import re
import secrets
import socket
import sqlite3
import ssl
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Barrier
from time import perf_counter, sleep
from benchmark_seed import seed

ROOT = Path(__file__).resolve().parents[2]
N = 50


def exercise(port, cert, password):
    host = f"127.0.0.1:{port}"
    ctx = ssl.create_default_context(cafile=str(cert))
    users = range(1,N+1)
    sessions = {i:{} for i in users}
    today = date.today().isoformat()

    def fetch(i, endpoint, data=None):
        client = HTTPSConnection("127.0.0.1",port,context=ctx,timeout=60)
        try:
            headers = {"Origin":"https://"+host, "Content-Type":"application/json", **sessions[i]}
            client.request("POST" if data is not None else "GET", "/team/"+endpoint,
                                    json.dumps(data) if data is not None else None, headers)
            response = client.getresponse()
            raw = response.read().decode()
            if response.status != 200:
                raise RuntimeError((endpoint,response.status,raw[:120]))
            if endpoint == "account":
                sessions[i]["Cookie"] = response.getheader("Set-Cookie").split(";")[0]
            if endpoint == "workspace":
                session = json.loads(re.search(r"window.dfSession=(.*?);</script>",raw).group(1))
                assert session["user"]["id"] == i and session["team"]
                sessions[i]["X-DeepFlow"] = session["nonce"]
                return
            return json.loads(raw)
        finally:
            client.close()

    def login(i):
        fetch(i,"account",dict(action="login",login="benchmark" if i==1 else f"user{i}",password=password))
        fetch(i,"workspace")

    def autosave(i,version):
        key = f"load-{i}"
        row = dict(id=key,what=f"content-{i}-{version}",d=today)
        assert fetch(i,"workspace-draft",dict(id=key,version=version,row=row))["version"] == version+1

    def publish(i):
        drafts = fetch(i,"my-drafts")
        assert len(drafts)==1 and drafts[0]["row"]["what"]==f"content-{i}-2"
        fetch(i,"workspace-records",[dict(draft_id=f"load-{i}",draft_version=3,work_date=today,
                                           task_id=i,task=f"설비 점검 {i}",body=f"content-{i}-2")])

    def phase(name,work,per_user=1):
        count = N*per_user
        ready = Barrier(count,timeout=30)
        def timed(index):
            ready.wait()
            before = perf_counter()
            work(index//per_user+1,index%per_user)
            return perf_counter()-before
        with ThreadPoolExecutor(max_workers=count) as pool:
            times=sorted(pool.map(timed,range(count)))
        print(f"{name}: {count} OK, p50={times[count//2]:.3f}s p95={times[math.ceil(.95*count)-1]:.3f}s max={times[-1]:.3f}s",flush=True)

    phase("login + workspace",lambda i,_:login(i))
    queries=[("workspace-tasks",None), ("kpis",None), ("workspace-history?date="+today,None),
             ("history-page",{"page":1}), ("inbox",{})]
    phase("home",lambda i,k:fetch(i,*queries[k]),len(queries))
    for version in range(3):
        phase("draft",lambda i,_:autosave(i,version))
    phase("verify + publish",lambda i,_:publish(i))


def run(folder):
    db,cert,key = [folder/name for name in ("test.sqlite3","cert.pem","private.key")]
    password=secrets.token_urlsafe(24)
    seed(db,1000,password)
    with sqlite3.connect(db) as conn:
        conn.execute("UPDATE account SET active=1,password=(SELECT password FROM account WHERE id=1)")
    conn.close()
    subprocess.run(["openssl","req","-x509","-newkey","rsa:2048","-nodes","-days","1",
                    "-keyout",str(key),"-out",str(cert),"-subj","/CN=127.0.0.1",
                    "-addext","subjectAltName=IP:127.0.0.1"],check=True,stderr=subprocess.PIPE)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port=sock.getsockname()[1]
    server=subprocess.Popen([sys.executable,"-m","backend.run","--team-host","127.0.0.1",
                             "--bind","127.0.0.1","--port",str(port),"--db",str(db),
                             "--cert",str(cert),"--key",str(key)],cwd=ROOT)
    try:
        for _ in range(100):
            if server.poll() is not None:
                raise RuntimeError("server exited")
            try:
                with socket.create_connection(("127.0.0.1",port),timeout=.1):
                    break
            except OSError:
                sleep(.1)
        exercise(port,cert,password)
    finally:
        server.terminate()
        server.wait(timeout=30)
    with sqlite3.connect(db) as conn:
        rows=conn.execute("SELECT task_id,payload FROM workspace_record WHERE draft_id LIKE 'load-%'").fetchall()
        assert len(rows)==N and len({i for i,_ in rows})==N
        for i,payload in rows:
            item=json.loads(payload)
            assert item["body"]==f"content-{i}-2" and item["author"]==f"담당{i:02}"
        assert conn.execute("PRAGMA integrity_check").fetchone()[0]=="ok"
        assert not conn.execute("PRAGMA foreign_key_check").fetchall()
        assert not conn.execute("SELECT 1 FROM workspace_draft WHERE payload IS NOT NULL").fetchall()
        print("Verified all 50 records, authors, drafts and SQLite integrity.")
    conn.close()


if __name__=="__main__":
    with TemporaryDirectory() as temp:
        run(Path(temp))
