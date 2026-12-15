const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const {execFileSync} = require('node:child_process');
const mysql = require('mysql2/promise');
const {send,login,stats,save,sleep,base} = require('./client.cjs');
const db=mysql.createPool({host:'127.0.0.1',port:+process.env.MYSQL_PORT,user:'bench',password:process.env.MYSQL_PASSWORD,database:'bench'});
const pids=Object.values(JSON.parse(process.env.LAB_PIDS));
const results=[];
function resource() {
  const lines=execFileSync('ps',['-p',pids.join(','),'-o','rss=,time='],{encoding:'utf8'}).trim().split('\n');
  let rss=0,seconds=0;
  for(const line of lines){const [kb,t]=line.trim().split(/\s+/);rss+=Number(kb);seconds+=t.split(':').reduce((v,n)=>v*60+Number(n),0);}
  return {rssMiB:rss/1024,seconds};
}
async function run(label,rate,duration,rep,target='gateway',countOverride=0) {
  const cohort=label+'-'+rate+'-'+rep;
  const body={...base,customer_id:cohort};
  const warm=await send({body,target});
  if(!warm.id) throw Error('warm-up failed '+JSON.stringify(warm));
  const total=countOverride||rate*duration;
  const rows=new Array(total);
  let issued=0, inflight=0;
  const before=resource(),rss=[before.rssMiB];
  const sampler=setInterval(()=>rss.push(resource().rssMiB),1000);
  const start=performance.now();
  async function request(index,due) {
    inflight++;
    try {
      const sent=performance.now()-start;
      const r=await send({body,target});
      rows[index]=[due,sent,performance.now()-start,r.status,Boolean(r.id&&r.product),r.source||''];
    }finally{inflight--;}
  }
  while(issued<total) {
    const now=performance.now()-start;
    if(!rate) {await request(issued++,now);if(issued<total)await sleep(30);continue;}
    while(issued<total && issued*1000/rate<=now) {
      const i=issued++,due=i*1000/rate;
      if(inflight<128) void request(i,due);
      else rows[i]=[due,null,null,-1,false,''];
    }
    if(issued<total) await sleep(Math.max(1,Math.min(5,issued*1000/rate-(performance.now()-start))));
  }
  while(inflight)await sleep(1);
  const elapsed=Math.max(duration,(performance.now()-start)/1000);
  clearInterval(sampler);
  const after=resource();
  const sent=rows.filter(x=>x[3]!==-1),completed=sent.filter(x=>x[3]>0);
  const success=completed.filter(x=>x[3]===200&&x[4]);
  const statuses={}; for(const x of rows)statuses[x[3]]=(statuses[x[3]]||0)+1;
  const latency=stats(sent.map(x=>x[2]-x[1]));
  const scheduled=stats(sent.map(x=>x[2]-x[0]));
  let audit=0;
  for(let n=0;n<20;n++){const [r]=await db.query('SELECT COUNT(*) n FROM audit_logs WHERE customer_id=?',[cohort]);audit=Number(r[0].n);if(audit>=success.length+1)break;await sleep(100);}
  const record={label,rate,rep,target,duration,elapsed,planned:total,sent:sent.length,completed:completed.length,success:success.length,failed:sent.length-success.length,dropped:total-sent.length,statuses,successfulRps:success.length/elapsed,completedRps:completed.length/elapsed,errorPct:100*(sent.length-success.length)/sent.length,latency,scheduled,peakMiB:Math.max(after.rssMiB,...rss),cpuPct:100*(after.seconds-before.seconds)/elapsed,auditRowsInclWarm:audit};
  results.push(record);save('load.json',results);
  fs.writeFileSync(path.join(process.env.BENCH_OUT,cohort+'.json.gz'),zlib.gzipSync(JSON.stringify(rows)));
  console.log(label,rate,rep,success.length,'/',total,'p99',scheduled.p99?.toFixed(1),'ms');
  return record;
}
(async()=>{
  await login();
  for(const target of ['engine','gateway','frontend']){
    await run('single-'+target,0,0,1,target,1);
    await run('unloaded-'+target,0,0,1,target,50);
  }
  await run('warm',100,5,1);
  const rates=[10,50,100,250,500,800,1000];
  for(const rate of rates)await run('burst',rate,5,1);
  for(const rep of [1,2]){
    await login();
    for(const rate of rep===1?rates:rates.toReversed()){
      await run('sustained',rate,60,rep);
    }
  }
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.end());
