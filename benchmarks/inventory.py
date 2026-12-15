"""Inventory explicit route registrations in the version under test."""
import json,pathlib,re,subprocess
root=pathlib.Path('src')
routes={}
for p in root.rglob('index.js'):
    found=re.findall(r"^app\.(get|post)\('([^']+)'",p.read_text(),re.M)
    if found:routes[str(p)]=[{'method':m.upper(),'path':path} for m,path in found]
files=subprocess.check_output(['git','ls-files'],text=True).splitlines()
tables=sorted(set(t for p in root.rglob('*.js') if not p.name.endswith('.test.js') for t in re.findall(r'CREATE TABLE IF NOT EXISTS (\w+)',p.read_text())))
report={'routes':routes,'namedRoutes':sum(map(len,routes.values())),'gatewayPublicBusinessRoutes':[e for e in routes['src/gateway/index.js'] if not (e['path'].startswith('/health/') or e['path'] in ('/version','/metrics'))],
'frontend':'generic /api middleware reverse proxy and static UI; no method-specific app.get/post route','tables':tables,'migrationFiles':[p for p in files if 'migration' in p.lower()],'dockerfiles':[p for p in files if p.startswith('src/') and p.endswith('/Dockerfile')],'roles':re.search(r'ALLOWED_ROLES = new Set\(\[([^\]]+)',pathlib.Path('src/shared/middleware/auth.js').read_text())[1],
'currencies':re.search(r'FCNR_ELIGIBLE_CURRENCIES = \[([^\]]+)',pathlib.Path('src/yield-engine/src/engine.js').read_text())[1]}
pathlib.Path('benchmarks/results/inventory.json').write_text(json.dumps(report,indent=2))
