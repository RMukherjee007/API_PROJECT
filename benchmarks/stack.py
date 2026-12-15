"""Disposable local stack. Run from the repository root."""
import json, os, pathlib, secrets, shutil, signal, socket, subprocess as sp, sys, tempfile, time
from urllib.request import urlopen
ROOT = pathlib.Path(__file__).resolve().parents[1]
os.chdir(ROOT)
OUT = pathlib.Path(os.environ.get("BENCH_OUT", "benchmarks/results")).resolve()
OUT.mkdir(parents=True, exist_ok=True)
stage = sys.argv[1] if len(sys.argv) > 1 else "load"
services = {"gateway":"gateway/index.js","engine":"yield-engine/src/index.js","bank":"bank-integration-service/src/index.js","esb":"esb/index.js","audit":"audit-service/src/index.js","auth":"auth-service/src/index.js","frontend":"frontend/index.js"}
ports = dict(zip([*services,"mysql","redis","fixture","fault","limited"], range(28410,28422)))
def url(name): return "http://127.0.0.1:"+str(ports[name])
def shell(*args): return sp.check_output(args,text=True).strip()
def wait(fn):
    for _ in range(200):
        try:
            if fn(): return
        except (OSError,sp.SubprocessError): pass
        time.sleep(.15)
    raise RuntimeError("lab startup timed out")
def http_ok(name,path):
    with urlopen(url(name)+path,timeout=1) as r: return r.status==200
def main(tmp):
    db = pathlib.Path(tmp)/"mysql"
    db.mkdir()
    sqlsock=tmp+"/db.sock"
    mysql=shutil.which("mysqld")
    redis=shutil.which("redis-server")
    admin=["mysql","--no-defaults","--socket="+sqlsock,"-uroot","--batch","--skip-column-names"]
    children={}
    logs=[]
    env={k:os.environ[k] for k in ("HOME","PATH","TMPDIR","LANG") if k in os.environ}
    env.update(NODE_ENV="production",MYSQL_HOST="127.0.0.1",MYSQL_USER="bench",MYSQL_PASSWORD=secrets.token_hex(18),MYSQL_DATABASE="bench",MYSQL_PORT=str(ports["mysql"]),REDIS_URL="redis://127.0.0.1:"+str(ports["redis"]),
        JWT_SECRET=secrets.token_hex(32),HMAC_SHARED_SECRET=secrets.token_hex(32),RATE_LIMIT_MAX="2000000",LOG_FILE="false",LOG_LEVEL="info",PUBLIC_API_BASE=url("gateway"),
        TMS_MARKET_DATA_URL=url("fixture")+"/rates",CBS_ADAPTER_URL=url("fixture")+"/unused",BENCH_OUT=str(OUT),BENCH_PORTS=json.dumps(ports))
    if stage=="default": env.pop("RATE_LIMIT_MAX")
    for name,key in zip(services,["GATEWAY","YIELD_ENGINE","BANK","ESB","AUDIT","AUTH","FRONTEND"]):
        env[key+"_PORT"]=str(ports[name])
    for name,key in {"engine":"YIELD_ENGINE_URL","esb":"ESB_URL","audit":"AUDIT_SERVICE_URL","auth":"AUTH_SERVICE_URL","bank":"BANK_INTEGRATION_SERVICE_URL"}.items():
        env[key]=url(name)
    def start(name,cmd,extra=None,quiet=False):
        f=open(os.devnull if quiet else OUT/(stage+"-"+name+".txt"),"w")
        logs.append(f)
        children[name]=sp.Popen(cmd,env={**env,**(extra or {})},stdout=f,stderr=f)
    for port in ports.values():
        with socket.socket() as sock:
            if sock.connect_ex(("127.0.0.1",port)) == 0:
                raise RuntimeError(f"loopback port {port} already has a listener")
    meta={"commit":shell("git","rev-parse","HEAD"),"machine":shell("sysctl","-n","machdep.cpu.brand_string"),"logicalCpus":os.cpu_count(),"ramBytes":shell("sysctl","-n","hw.memsize"),"os":shell("sw_vers"),"node":shell("node","-v"),"mysql":shell(mysql,"--version"),"redis":shell(redis,"--version"),"stage":stage,"ports":ports,"localTime":time.strftime("%Y-%m-%dT%H:%M:%S%z")}
    (OUT/(stage+"-host.json")).write_text(json.dumps(meta,indent=2))
    try:
        with open(OUT/(stage+"-init.txt"),"w") as f:
            sp.run([mysql,"--no-defaults","--initialize-insecure","--datadir="+str(db)],stdout=f,stderr=f,check=True)
        start("mysql",[mysql,"--no-defaults","--datadir="+str(db),"--socket="+sqlsock,"--bind-address=127.0.0.1","--port="+str(ports["mysql"]),"--mysqlx=0","--pid-file="+tmp+"/mysql.pid","--skip-log-bin"])
        wait(lambda: sp.run([*admin,"-e","SELECT 1"],stdout=sp.DEVNULL,stderr=sp.DEVNULL).returncode==0)
        sp.run(admin,input="CREATE DATABASE bench; CREATE USER 'bench'@'127.0.0.1' IDENTIFIED BY '"+env["MYSQL_PASSWORD"]+"'; GRANT ALL ON bench.* TO 'bench'@'127.0.0.1';",text=True,check=True)
        start("redis",[redis,"--bind","127.0.0.1","--port",str(ports["redis"]),"--save","","--appendonly","no","--dir",tmp])
        start("fixture",["node","benchmarks/fixture.cjs"])
        wait(lambda: http_ok("fixture","/rates"))
        for name,path in services.items():
            extra={"BANK_INTEGRATION_SERVICE_URL":url("fault")} if name=="gateway" and stage=="checks" else {}
            start(name,["node","-r","./benchmarks/loopback.cjs","src/"+path],extra,quiet=True)
        wait(lambda: http_ok("audit","/health/ready") and http_ok("gateway","/health/ready") and http_ok("auth","/health/live") and http_ok("frontend","/"))
        if stage=="checks":
            start("uncached",["node","-r","./benchmarks/loopback.cjs","src/gateway/index.js"],{"GATEWAY_PORT":str(ports["limited"]),"REDIS_ENABLED":"false","BANK_INTEGRATION_SERVICE_URL":url("fault")},quiet=True)
            wait(lambda:http_ok("limited","/health/live"))
        env["LAB_PIDS"]=json.dumps({k:v.pid for k,v in children.items()})
        sp.run(["node","benchmarks/"+stage+".cjs"],env=env,check=True)
    finally:
        for p in reversed(list(children.values())):
            if p.poll() is None: p.terminate()
        for p in children.values():
            try: p.wait(12)
            except sp.TimeoutExpired: p.kill();p.wait()
        for f in logs:f.close()
if __name__=="__main__":
    signal.signal(signal.SIGTERM,lambda *_:sys.exit(143))
    with tempfile.TemporaryDirectory(prefix="yield-lab-",dir="/tmp") as tmp: main(tmp)
