const {send,base,login,save,stats,sleep}=require('./client.cjs');
(async()=>{
 await login();
 const samples=[],start=performance.now();
 for(let i=0;i<200;i++){
   await sleep(Math.max(0,start+i*100-performance.now()));
   samples.push(await send({body:{...base,customer_id:'default-policy'}}));
 }
 save('default.json',{targetRps:10,planned:200,elapsedMs:performance.now()-start,samples,latencies:stats(samples.map(x=>x.ms))});
})().catch(e=>{console.error(e);process.exitCode=1;});
