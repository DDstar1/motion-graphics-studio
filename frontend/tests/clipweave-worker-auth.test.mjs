import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { clipweaveWorkerRequest } from '../src/lib/clipweave-worker-client.ts';
import { routeVastJobWorker, startVastRender } from '../src/lib/server/vast-render.ts';

test('TLS pins the worker certificate and rejects unauthorized requests', async () => {
  const cert=readFileSync(new URL('./fixtures/worker-test.cert.pem',import.meta.url),'utf8');
  const key=readFileSync(new URL('./fixtures/worker-test.key.pem',import.meta.url),'utf8');
  const saved={...process.env}; let submissions=0;
  const secret='test-only-secret-'.repeat(3);
  const server=createServer({cert,key},(req,res)=>{
    if(req.headers.authorization!==`Bearer ${secret}`){res.writeHead(401);res.end('{}');return;}
    let raw='';req.on('data',part=>raw+=part);req.on('end',()=>{
      res.setHeader('Content-Type','application/json');
      if(req.method==='POST'){submissions++;res.end(JSON.stringify({accepted:true,input:JSON.parse(raw).input}));}
      else res.end(JSON.stringify({ready:true}));
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url=`https://127.0.0.1:${server.address().port}/clipweave/health`;
  try {
    Object.assign(process.env,{CLIPWEAVE_WORKER_SECRET:secret,CLIPWEAVE_WORKER_TLS_CERT:cert});
    assert.equal((await clipweaveWorkerRequest(url)).ready,true);
    assert.deepEqual((await clipweaveWorkerRequest(url.replace('health','generate'),{input:{job:'test'}})).input,{job:'test'});
    process.env.CLIPWEAVE_WORKER_SECRET='wrong-secret-'.repeat(4);
    await assert.rejects(clipweaveWorkerRequest(url.replace('health','generate'),{input:{}}),/401/);
    process.env.CLIPWEAVE_WORKER_SECRET=secret;
    process.env.CLIPWEAVE_WORKER_TLS_CERT=readFileSync(new URL('./fixtures/untrusted-test.cert.pem',import.meta.url),'utf8');
    await assert.rejects(clipweaveWorkerRequest(url));
    process.env.CLIPWEAVE_WORKER_TLS_CERT=cert;
    assert.throws(()=>clipweaveWorkerRequest(url.replace('https:','http:')),/HTTPS/);
    assert.equal(submissions,1);
  } finally {
    for(const name of ['CLIPWEAVE_WORKER_SECRET','CLIPWEAVE_WORKER_TLS_CERT'])
      if(saved[name]===undefined)delete process.env[name];else process.env[name]=saved[name];
    await new Promise(resolve=>server.close(resolve));
  }
});

test('direct routing preserves the real Vast task in the authenticated capacity session', async () => {
  const cert=readFileSync(new URL('./fixtures/worker-test.cert.pem',import.meta.url),'utf8');
  const key=readFileSync(new URL('./fixtures/worker-test.key.pem',import.meta.url),'utf8');
  const saved={...process.env}, originalFetch=globalThis.fetch;
  let busy=false,profile='standard',submitted=0,providerReady=true,routedPort='9999',tracked=true;
  let captured;
  const secret='test-only-secret-'.repeat(3);
  const server=createServer({cert,key},(req,res)=>{
    if(req.headers.authorization!==`Bearer ${secret}`){res.writeHead(401);res.end('{}');return;}
    let raw='';req.on('data',chunk=>raw+=chunk);req.on('end',()=>{
      res.setHeader('Content-Type','application/json');
      if(req.method==='GET')res.end(JSON.stringify({ready:true,busy,profile,protocol:1}));
      else {submitted++;const payload=JSON.parse(raw);captured=payload;res.end(JSON.stringify({accepted:true,job_id:payload.input.delivery.job_id}));}
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  Object.assign(process.env,{VASTAI_API_KEY:'test',CLIPWEAVE_WORKER_AUTH:'true',
    CLIPWEAVE_WORKER_SECRET:secret,CLIPWEAVE_WORKER_TLS_CERT:cert,VAST_BF16_ACCEPTS_STANDARD:'false'});
  globalThis.fetch=async url=>String(url).includes('/endptjobs/')?Response.json({result:{api_key:'capacity-only',max_workers:1}})
    :String(url).includes('/instances/')?Response.json({instances:[{label:'clipweave-minimax-h3:38350:48221',
      actual_status:'running',public_ipaddr:'127.0.0.1',ports:{'3000/tcp':[{HostPort:'9999'}],
        '18290/tcp':[{HostPort:String(server.address().port)}]}}]})
    :providerReady?Response.json({url:`http://127.0.0.1:${routedPort}`,signature:'vast-signed',request_idx:tracked?123:0,reqnum:0,cost:100})
    :Response.json({request_idx:124,status:'provider has no routable worker'});
  try {
    const routed=await routeVastJobWorker('standard',0);
    assert.ok(routed.grant.direct_url.startsWith('https:'));
    assert.equal(routed.requestIndex,123);
    assert.equal(await startVastRender(routed.key,routed.grant,{delivery:{job_id:'test-job'}}),'vast:direct:test-job');
    assert.equal(submitted,1);
    assert.deepEqual(captured.capacity_grant,{url:'http://127.0.0.1:9999',signature:'vast-signed',request_idx:123,reqnum:0,cost:100});
    await assert.rejects(startVastRender(routed.key,{...routed.grant,request_idx:0},{delivery:{job_id:'untracked'}}),/tracked render task/);
    assert.equal(submitted,1);
    tracked=false;const untracked=await routeVastJobWorker('standard',0);assert.equal(untracked.grant,null);assert.equal(untracked.diagnostic.reason,'untracked_provider_grant');
    tracked=true;
    providerReady=false;assert.equal((await routeVastJobWorker('standard',0)).grant,null);
    providerReady=true;routedPort='9998';assert.equal((await routeVastJobWorker('standard',0)).grant,null);
    routedPort='9999';
    busy=true;assert.equal((await routeVastJobWorker('standard',0)).diagnostic.reason,'worker_busy');
    busy=false;profile='enhanced';assert.equal((await routeVastJobWorker('standard',0)).diagnostic.reason,'worker_profile_mismatch');
    profile='standard';process.env.CLIPWEAVE_WORKER_SECRET='different-test-secret-'.repeat(3);
    const denied=await routeVastJobWorker('standard',0);assert.equal(denied.grant,null);assert.equal(denied.diagnostic.reason,'worker_health_failed');assert.equal(denied.diagnostic.http_status,401);
    assert.ok(!JSON.stringify(denied.diagnostic).includes('different-test-secret'));
  } finally {
    globalThis.fetch=originalFetch;
    for(const name of ['VASTAI_API_KEY','CLIPWEAVE_WORKER_AUTH','CLIPWEAVE_WORKER_SECRET','CLIPWEAVE_WORKER_TLS_CERT','VAST_BF16_ACCEPTS_STANDARD'])
      if(saved[name]===undefined)delete process.env[name];else process.env[name]=saved[name];
    await new Promise(resolve=>server.close(resolve));
  }
});
