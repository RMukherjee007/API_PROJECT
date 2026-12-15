const Redis=require('ioredis');
const mysql=require('mysql2/promise');
const {randomUUID}=require('node:crypto');
const {send,login,stats,save,sleep,base,ports}=require('./client.cjs');
const redis=new Redis(process.env.REDIS_URL);
const db=mysql.createPool({host:'127.0.0.1',port:+process.env.MYSQL_PORT,user:'bench',password:process.env.MYSQL_PASSWORD,database:'bench'});
const url=name=>'http://127.0.0.1:'+ports[name];
const ctl=async(action='')=>(await fetch(url('fixture')+'/'+action)).json();
async function audit(id){
  const [rows]=await db.query('SELECT recommendation_id FROM audit_logs WHERE customer_id=?',[id]);
  return rows.map(x=>x.recommendation_id);
}
async function security(){
  const scenarios=[];
  for(const [name,opts,status,code] of [['bad HMAC',{bad:true},401,'SIGNATURE_MISMATCH'],['expired timestamp',{stale:true},401,'TIMESTAMP_SKEW'],['RM override',{body:{...base,is_manual_override:true}},403,'INSUFFICIENT_ROLE']]){
    const body={...base,...opts.body,customer_id:'security-'+scenarios.length};
    const rows=await Promise.all(Array.from({length:10},()=>send({...opts,body})));
    scenarios.push({name,concurrency:10,expected:[status,code],correct:rows.filter(r=>r.status===status&&r.code===code).length,rows,auditIds:await audit(body.customer_id)});
  }
  for(const n of [1,8,32]){
    const body={...base,customer_id:'idempotency-'+n};
    const key=randomUUID();
    const rows=await Promise.all(Array.from({length:n},()=>send({body,key})));
    await sleep(100);
    const replay=await send({body,key}),conflict=await send({body:{...body,principal_amount:'60000.00'},key});
    const ids=await audit(body.customer_id);
    const correct=rows.filter(r=>(r.status===200&&r.id===ids[0])||(r.status===409&&r.code==='IDEMPOTENCY_CONFLICT')).length;
    scenarios.push({name:'shared key',concurrency:n,rows,replay,conflict,auditIds:ids,correct,pass:correct===n&&ids.length===1&&rows.some(r=>r.id===ids[0])&&replay.id===ids[0]&&replay.replay==='true'&&conflict.status===409&&conflict.code==='IDEMPOTENCY_CONFLICT'});
  }
  save('security-live.json',scenarios);
}
async function faults(){
  const matrix=[];
  for(const mode of ['healthy','down','slow','both','recovered']){
    await ctl('mode/'+(['both','recovered'].includes(mode)?(mode==='both'?'down':'healthy'):mode));
    const esb=JSON.parse(process.env.LAB_PIDS).esb;
    if(mode==='both')process.kill(esb,'SIGSTOP');
    let rows;
    try {
      rows=await Promise.all(Array.from({length:5},(_,i)=>send({inspect:true,body:{...base,customer_id:'fault-'+mode+'-'+i}})));
    } finally {if(mode==='both')process.kill(esb,'SIGCONT');}
    matrix.push({mode,rows,attempts:(await ctl()).attempts,latency:stats(rows.map(r=>r.ms)),success:rows.filter(r=>r.status===200&&r.id).length});
  }
  save('faults.json',matrix);
}
async function cache(){
  const results=[];
  const ids=Array.from({length:20},(_,i)=>'cache-'+i);
  const keys=ids.flatMap(id=>['cbs_portfolio:'+id,'cbs_portfolio_cache:'+id]);
  // Identical client IDs/body order. Clear only this disposable dataset before each arm.
  for(const rep of [1,2,3]){
    const modes=rep===2?['off','on']:['on','off'];
    for(const mode of modes){
      await redis.del(...keys);await ctl('mode/healthy');
      const rows=[],start=performance.now();
      for(let batch=0;batch<100;batch++){
        const requests=Array.from({length:8},(_,j)=>send({target:mode==='on'?'gateway':'limited',body:{...base,customer_id:ids[(batch*8+j)%ids.length]}}));
        rows.push(...await Promise.all(requests));
      }
      const elapsed=(performance.now()-start)/1000;
      const good=rows.filter(r=>r.status===200&&r.id),hits=good.filter(r=>r.source==='CACHE_HIT'),misses=good.filter(r=>r.source==='CBS_FETCH');
      results.push({rep,mode,elapsed,success:good.length,rps:good.length/elapsed,latency:stats(rows.map(x=>x.ms)),hitLatency:stats(hits.map(x=>x.ms)),missLatency:stats(misses.map(x=>x.ms)),hits:hits.length,misses:misses.length,bankHopAttempts:(await ctl()).attempts,rows});
    }
  }
  // With the same Redis-backed gateway, distinguish portfolio hits/misses only.
  const paired=[];
  for(let i=0;i<150;i++){
    const id=ids[i%ids.length],body={...base,customer_id:id};
    // Alternate order across pairs; an untimed primer establishes the hit.
    const order=i%2?['hit','miss']:['miss','hit'];
    const pair={};
    for(const arm of order){
      if(arm==='miss')await redis.del('cbs_portfolio:'+id);
      else if(!(await redis.exists('cbs_portfolio:'+id)))await send({body});
      pair[arm]=await send({body});
    }
    paired.push(pair);
  }
  save('cache.json',{results,paired});
}
async function financialHttp(){
  const probes=[
    {label:'invalid calendar date',body:{value_date:'2030-02-30'}},
    {label:'13-month term with fixture forward tenor missing',body:{tenure_months:13}},
    {label:'nonempty supplied portfolio',body:{
      assets:[{asset_type:'SAVINGS_ACCOUNT',currency:'INR',market_value:'1000000.00'}],
      liabilities:[{liability_type:'HOME_LOAN',currency:'INR',outstanding_principal:'1200001.00'}]
    }}
  ];
  for(const [i,probe] of probes.entries()){
    const id='financial-http-'+i;
    probe.result=await send({body:{...base,...probe.body,customer_id:id},inspect:true});
    await sleep(100);
    probe.auditIds=await audit(id);
  }
  save('finance-http.json',probes);
}
async function crosscheck(){
  const autocannon=require('./tooling/node_modules/autocannon');
  const response=await fetch(url('auth')+'/api/v1/auth/login',{method:'POST'});
  const cookie=response.headers.getSetCookie().find(x=>x.startsWith('access_token=')).split(';')[0];
  const body={...base,tenure_months:12,customer_id:'autocannon-frontend'};
  const warm=await send({target:'frontend',body});
  if(!warm.id)throw Error('frontend primer failed');
  const statuses={},products={},ids=new Set();let invalidBodies=0;
  const result=await autocannon({url:url('frontend')+'/api/optimize',connections:100,duration:10,pipelining:1,
    requests:[{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body),
      onResponse(status,raw){
        statuses[status]=(statuses[status]||0)+1;
        try{const data=JSON.parse(raw);if(!data.metadata?.recommendation_id||!data.advisory?.recommended_product)throw Error();
          ids.add(data.metadata.recommendation_id);const p=data.advisory.recommended_product;products[p]=(products[p]||0)+1;
        }catch{invalidBodies++;}
      }}]});
  await sleep(750);
  const audited=await audit(body.customer_id);
  const durable=new Set(audited);
  save('autocannon.json',{result,statuses,products,invalidBodies,uniqueValidIds:ids.size,missingAuditIds:[...ids].filter(id=>!durable.has(id)).length,auditRowsIncludingPrimer:audited.length});
}
(async()=>{await login();await security();await faults();await cache();await financialHttp();await crosscheck();})()
 .catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await db.end();redis.disconnect();});
