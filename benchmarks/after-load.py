"""Serialize the follow-up labs with the load matrix to avoid resource contention."""
import json,os,pathlib,socket,subprocess,sys,time
out=pathlib.Path(os.environ.get('BENCH_OUT','benchmarks/results'))
for _ in range(600):
    try:
        completed=sum(r['label']=='sustained' for r in json.loads((out/'load.json').read_text()))
    except (OSError,ValueError): completed=0
    if completed==14:
        with socket.socket() as sock:
            if sock.connect_ex(('127.0.0.1',28417))!=0:break
    time.sleep(2)
else:raise RuntimeError('load matrix did not finish within 20 minutes')
for name in ['checks','default']:
    subprocess.run([sys.executable,'benchmarks/stack.py',name],check=True)
