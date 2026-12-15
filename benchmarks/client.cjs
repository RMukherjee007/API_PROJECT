const http = require('node:http');
const {randomUUID} = require('node:crypto');
const {buildSignedRequestHeaders} = require('../src/shared/utils/helpers');
const fs = require('node:fs');
const path = require('node:path');
const ports = JSON.parse(process.env.BENCH_PORTS);
const agent = new http.Agent({keepAlive:true,maxSockets:128});
const base = {customer_id:'warm-rm',principal_amount:'50000.00',base_currency:'USD',value_date:'2030-01-15',tenure_months:36,channel:'RM_PORTAL',branch_code:'HQ'};
let cookie;
async function login() {
  const r=await fetch('http://127.0.0.1:'+ports.auth+'/api/v1/auth/login',{method:'POST'});
  if (!r.ok) throw Error('login '+r.status);
  cookie=r.headers.getSetCookie().find(x=>x.startsWith('access_token=')).split(';')[0];
}
function send({body=base,key=randomUUID(),target='gateway',bad=false,stale=false,inspect=false}={}) {
  const start=performance.now();
  const data=JSON.stringify(body);
  const route=target==='frontend'?'/api/optimize':'/optimize';
  const headers=buildSignedRequestHeaders({secret:process.env.HMAC_SHARED_SECRET,method:'POST',path:route,body:data,userRole:'RM',employeeId:'EMP-PLACEHOLDER',timestamp:String(Date.now()-(stale?120000:0)),extraHeaders:{cookie,'idempotency-key':key,'content-type':'application/json'}});
  if(bad) headers['X-Internal-Signature']='0'.repeat(64);
  return new Promise(resolve=>{
    const end=(status,obj,source,replay)=>resolve({ms:performance.now()-start,status,id:obj?.metadata?.recommendation_id,product:obj?.advisory?.recommended_product,positions:obj?.metadata?.portfolio_enrichment?.positions_injected,code:obj?.error_code,source,replay,...(inspect?{projection:obj?.advisory?.projection,trace:obj?.decision_trace}:{})});
    const req=http.request({hostname:'127.0.0.1',port:ports[target],path:route,method:'POST',agent,headers,signal:AbortSignal.timeout(15000)},res=>{
      let raw='';res.setEncoding('utf8');res.on('data',s=>raw+=s);
      res.on('end',()=>{let obj;try{obj=JSON.parse(raw);}catch{}end(res.statusCode,obj,res.headers['x-portfolio-source'],res.headers['x-idempotency-replay']);});
      res.on('error',()=>end(0));
    });
    req.on('error',()=>end(0));req.end(data);
  });
}
function stats(values) {
  if(!values.length)return {};
  const sorted=values.toSorted((a,b)=>a-b);
  const q=p=>sorted[Math.max(0,Math.ceil(sorted.length*p)-1)];
  return {mean:values.reduce((a,b)=>a+b,0)/values.length,p50:q(.5),p95:q(.95),p99:q(.99),max:sorted.at(-1)};
}
const save=(name,obj)=>fs.writeFileSync(path.join(process.env.BENCH_OUT,name),JSON.stringify(obj,null,2));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
module.exports={send,login,stats,save,sleep,ports,base};
