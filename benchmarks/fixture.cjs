const http = require('node:http');
const ports = JSON.parse(process.env.BENCH_PORTS);
const currencies = 'USD GBP EUR CAD AUD SGD JPY CHF HKD AED SAR QAR OMR BHD KWD'.split(' ');
const spots = [83.5,106.2,90.4,61.1,55.3,62,.55,94.8,10.69,22.73,22.26,22.93,216.88,221.48,272.1];
const spot = Object.fromEntries(currencies.map((c,i)=>[c,spots[i]]));
let mode='healthy', attempts=0;
http.createServer((req,res)=>{
  if(req.url==='/rates') return res.end(JSON.stringify({spot}));
  if(req.url.startsWith('/mode/')) {mode=req.url.split('/').pop();attempts=0;}
  res.end(JSON.stringify({mode,attempts}));
}).listen(ports.fixture,'127.0.0.1');
// Test-only fault injection on the bank adapter hop. Control stays on loopback.
http.createServer(async(req,res)=>{
  attempts++;
  if(mode==='slow') return setTimeout(()=>res.writeHead(503).end(),4000).unref();
  if(mode==='down') return res.writeHead(503).end();
  try {
    const upstream=await fetch('http://127.0.0.1:'+ports.bank+req.url,{headers:req.headers});
    res.writeHead(upstream.status,{'content-type':'application/json'}).end(await upstream.text());
  } catch {res.writeHead(503).end();}
}).listen(ports.fault,'127.0.0.1');
