const fs=require('node:fs');
const path=require('node:path');
const {computeYield,validateOptimizeRequest}=require('../src/yield-engine/src/engine');
const out='benchmarks/results',inputs=JSON.parse(fs.readFileSync(path.join(out,'finance-inputs.json')));
const cases=inputs.map(c=>{
 const b=c.body,pair=b.base_currency+'/INR',term=b.tenure_months;
 const snapshot={spot:{'USD/INR':'83.50',[pair]:c.spot},forward:{[pair]:{[term]:c.forward}},rates_as_of:'2030-01-15'};
 const feed={getFeed:()=>snapshot,getPolicyStore:()=>({fcnr:{[b.base_currency]:{[term]:c.fcnr}},nre:{[term]:c.nre}}),getRatesAsOf:()=>snapshot.rates_as_of};
 return {c,b,feed,ctx:{rateFeed:feed,portfolioSource:'CLIENT_INPUT',userRole:'RM',employeeId:'lab',traceparent:'local'}};
});
function evalOne({b,ctx,feed}){
 const invalid=validateOptimizeRequest(b,'local',feed);
 if(invalid)return {error:invalid.errorCode};
 return computeYield(b,ctx);
}
const rows=cases.map((item,index)=>{
 const {c}=item,r=evalOne(item),e=c.expected;
 if(r.error)return {index,error:r.error,match:false};
 const a=r.advisory,p=a.projection,follow=p.followed_advice,other=p.did_not_follow_advice;
 const values={};
 values[follow.product==='EQUAL_YIELD'?'NRE':follow.product]=Number(follow.projected_amount);values[other.product]=Number(other.projected_amount);
 return {index,product:a.recommended_product,match:a.recommended_product===e.product,stress:r.decision_trace.high_stress_flag,stressMatch:r.decision_trace.high_stress_flag===e.stress,
   nreDelta:Number((values.NRE-Number(e.nreBase)).toFixed(6)),fcnrDelta:e.fcnrBase===null?null:Number((values.FCNR-Number(e.fcnrBase)).toFixed(6)),
   hedgedDelta:e.hedged===null?null:Number((Number(r.decision_trace.y_nre_hedged_pct)-Number(e.hedged)).toFixed(6))};
});
const boundary=[];
for(const [label,changes,expected] of [
 ['below USD minimum',{principal_amount:'999.99'},'PRINCIPAL_BELOW_MINIMUM'],['at USD minimum',{principal_amount:'1000.00'},'OK'],
 ['below minimum tenure',{tenure_months:11},'TENURE_OUT_OF_RANGE'],['above maximum tenure',{tenure_months:61},'TENURE_OUT_OF_RANGE'],
 ['unsupported currency',{base_currency:'XYZ'},'INVALID_CURRENCY'],['GCC ordinary branch',{base_currency:'AED',branch_code:'HQ'},'GCC_REQUIRES_IFSC_BRANCH'],
 ['past date',{value_date:'2000-01-01'},'VALUE_DATE_IN_PAST'],['Gregorian non-date',{value_date:'2030-02-30'},'CLIENT_REJECTION'],
 ['intermediate tenor without forward quote',{tenure_months:13},'CONTROLLED_UNAVAILABLE']]){
 const item=cases[0],b={...item.b,...changes};
 let actual;
 try{const bad=validateOptimizeRequest(b,'local',item.feed);if(bad)actual=bad.errorCode;else{computeYield(b,item.ctx);actual='OK';}}catch(e){actual='THREW: '+e.message;}
 boundary.push({label,expected,actual,pass:actual===expected});
}
const times=[],batchMs=[];
for(let rep=0;rep<6;rep++){
 const a=performance.now();
 for(const item of cases){const t=performance.now();computeYield(item.b,item.ctx);if(rep)times.push(performance.now()-t);}
 if(rep)batchMs.push(performance.now()-a);
}
fs.writeFileSync(path.join(out,'finance.json'),JSON.stringify({rows,boundary,batchSize:cases.length,batchMs,individualMs:times}));
