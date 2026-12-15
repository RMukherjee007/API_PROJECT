"""Check that the saved summaries and report links reconcile with underlying observations."""
from collections import Counter
import gzip,json,math,pathlib,re,statistics
root=pathlib.Path(__file__).resolve().parent
results=root/'results'
def read(name):return json.loads((results/name).read_text())
def close(left,right):return math.isclose(left,right,rel_tol=1e-8,abs_tol=1e-8)
total=valid=failures=drops=0
for r in read('load.json'):
    stem=f"{r['label']}-{r['rate']}-{r['rep']}"
    with gzip.open(results/(stem+'.json.gz'),'rt') as f: rows=json.load(f)
    sent=[x for x in rows if x[3]!=-1]
    received=[x for x in sent if x[3]>0]
    good=[x for x in received if x[3]==200 and x[4]]
    assert (len(rows),len(sent),len(received),len(good))==(r['planned'],r['sent'],r['completed'],r['success']),stem
    assert dict(Counter(str(x[3]) for x in rows))==r['statuses'],stem
    for field,column in [('latency',1),('scheduled',0)]:
        latency=sorted(x[2]-x[column] for x in sent)
        assert close(statistics.mean(latency),r[field]['mean']),stem
        assert close(latency[-1],r[field]['max']),stem
        for n in [50,95,99]:assert close(latency[math.ceil(n*len(latency)/100)-1],r[field]['p'+str(n)]),stem
    assert close(len(good)/r['elapsed'],r['successfulRps']),stem
    total+=len(rows);valid+=len(good);failures+=len(sent)-len(good);drops+=len(rows)-len(sent)
cache=read('cache.json')
for t in cache['results']:
    assert len(t['rows'])==800
    assert sum(s.get('source')=='CACHE_HIT' for s in t['rows'])==t['hits']
    assert sum(s.get('source')=='CBS_FETCH' for s in t['rows'])==t['misses']
    assert close(t['success']/t['elapsed'],t['rps'])
finance=read('finance.json');inputs=read('finance-inputs.json')
assert len(finance['rows'])==len(inputs)
for row,input in zip(finance['rows'],inputs):
    assert (row['product']==input['expected']['product'])==row['match']
assert len(read('default.json')['samples'])==200
for file in ['REPORT.md','README.md']:
    for target in re.findall(r'\]\(([^)]+)\)',(root/file).read_text()):
        if not target.startswith('http'):assert (root/target).is_file(),(file,target)
print(json.dumps(dict(checkedLoadRuns=len(read('load.json')),plannedAllRuns=total,validAllRuns=valid,failedAllRuns=failures,droppedAllRuns=drops,cacheTrials=len(cache['results']),financialCases=len(inputs),linksChecked=True),indent=2))
