import test from 'node:test';
import assert from 'node:assert/strict';
import { routeVastJobWorker } from '../src/lib/server/vast-render.ts';

test('Standard can borrow Enhanced; Enhanced never routes to Standard', async () => {
  const fetchBefore = globalThis.fetch;
  const saved = {...process.env};
  Object.assign(process.env, {VASTAI_API_KEY:'test', CLIPWEAVE_WORKER_AUTH:'false', VAST_BF16_ENDPOINT_ID:'40231',
    VAST_BF16_ENDPOINT_NAME:'clipweave-minimax-h3-bf16', VAST_BF16_ACCEPTS_STANDARD:'true'});
  let primaryReady=false, running=true, urls=[];
  globalThis.fetch = async (url, options) => {
    urls.push(String(url));
    if(String(url).includes('/autojobs/')) return Response.json({results:[]});
    if(String(url).includes('/instances/')) return Response.json({instances:running?[{
      id:123,label:'clipweave-minimax-h3-bf16:40231:50229', actual_status:'running',intended_status:'running'}]:[]});
    if(String(url).includes('/endptjobs/')) return Response.json({result:{api_key:String(url).includes('40231')?'enhanced':'standard',max_workers:1}});
    const input=JSON.parse(options.body);
    return Response.json(input.api_key==='enhanced'||primaryReady
      ? {url:'https://worker.test:8080',signature:'signed',request_idx:22} : {request_idx:11});
  };
  try {
    const standard=await routeVastJobWorker('standard',0);
    assert.equal(standard.workerProfile,'enhanced');
    assert.equal(standard.key,'enhanced');
    assert.equal(standard.requestIndex,11);
    urls=[];
    const budgetBlocked=await routeVastJobWorker('standard',0,0,1,true);
    assert.equal(budgetBlocked.workerProfile,'enhanced','Recovery limits still permit already-running Enhanced fallback');
    assert.ok(urls.every(url=>!url.includes('/autojobs/')),'Existing-only routing cannot search or rewrite recruitment');
    assert.ok(urls.every(url=>!url.includes('/endptjobs/38350/')),'No primary recruitment when no running primary worker exists');
    urls=[];
    const enhanced=await routeVastJobWorker('enhanced',0);
    assert.equal(enhanced.workerProfile,'enhanced');
    assert.ok(urls.every(url=>!url.includes('38350')));
    primaryReady=true; urls=[];
    assert.equal((await routeVastJobWorker('standard',0)).workerProfile,'standard');
    assert.ok(urls.every(url=>!url.includes('40231')));
    primaryReady=false; running=false; urls=[];
    assert.equal((await routeVastJobWorker('standard',0)).grant,null);
    assert.ok(urls.every(url=>!url.includes('40231')));
    running=true; process.env.VAST_BF16_ACCEPTS_STANDARD='false'; urls=[];
    assert.equal((await routeVastJobWorker('standard',0)).grant,null);
    assert.ok(urls.every(url=>!url.includes('40231')));
  } finally {
    globalThis.fetch=fetchBefore;
    for(const key of ['VASTAI_API_KEY','CLIPWEAVE_WORKER_AUTH','VAST_BF16_ENDPOINT_ID','VAST_BF16_ENDPOINT_NAME','VAST_BF16_ACCEPTS_STANDARD'])
      if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];
  }
});
