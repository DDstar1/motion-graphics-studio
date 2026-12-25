import test from 'node:test';
import assert from 'node:assert/strict';
import { accountRequestCache } from '../src/lib/account-request-cache.ts';

test('reuses fresh data and combines simultaneous reads', async () => {
 const cache=accountRequestCache(60000);let calls=0;let resolve;
 const request=new Promise(r=>resolve=r);
 const load=()=>{calls++;return request;};
 const first=cache.read('one',load);const second=cache.read('one',load);
 resolve({balance:42});await Promise.all([first,second]);
 assert.equal((await cache.read('one',load)).balance,42);assert.equal(calls,1);
});
test('billing refresh bypasses pending older reads and cannot be overwritten',async()=>{
 const cache=accountRequestCache(60000);let finishOld;
 const old=cache.read('one',()=>new Promise(r=>finishOld=r));
 await cache.read('one',async()=>9,true);finishOld(2);await old;
 assert.equal(cache.peek('one'),9);
});
test('changing account or clearing drops cached data and rejects old writeback',async()=>{
 const cache=accountRequestCache(60000);let finish;
 const old=cache.read('one',()=>new Promise(r=>finish=r));
 await cache.read('two',async()=>7);finish(99);await old;
 assert.equal(cache.peek('one'),undefined);assert.equal(cache.peek('two'),7);
 cache.clear();assert.equal(cache.peek('two'),undefined);
});
test('expired data reloads and rejected requests can retry',async()=>{
 const cache=accountRequestCache(-1);let calls=0;
 await cache.read('one',async()=>++calls);await cache.read('one',async()=>++calls);
 assert.equal(calls,2);
 await assert.rejects(cache.read('one',async()=>{throw Error('offline');}),/offline/);
 assert.equal(await cache.read('one',async()=>3),3);
});

// Exercise the actual API loaders with a mocked network, without paid jobs.
test('wallet and platform loaders reuse responses while forced refresh fetches again', async () => {
 const { readFileSync } = await import('node:fs');
 const ts = (await import('typescript')).default;
 let source = readFileSync(new URL('../src/lib/account-requests.ts', import.meta.url), 'utf8');
 source = source.replace("'./account-request-cache'", JSON.stringify(new URL('../src/lib/account-request-cache.ts', import.meta.url).href));
 const code = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
 const api = await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
 const original = globalThis.fetch;
 const paths=[];
 globalThis.fetch=async (path)=>{paths.push(path);return Response.json(path==='/api/wallet'?{balance_cents:100,reserved_cents:0,unlimited:false}:{voices:[{id:'v',name:'Voice',tags:[]}]});};
 try {
  await Promise.all([api.loadWallet('one','token'),api.loadWallet('one','token')]);
  await api.loadWallet('one','token');
  await Promise.all([api.loadPlatformCatalog('one','token'),api.loadPlatformCatalog('one','token')]);
  await api.loadPlatformCatalog('one','token');
  assert.equal(paths.filter(p=>p==='/api/wallet').length,1);
  assert.equal(paths.filter(p=>p==='/api/platform-voices').length,1);
  await api.loadWallet('one','token',true);await api.loadPlatformCatalog('one','token',true);
  assert.equal(paths.length,4);
  api.clearAccountRequests();await api.loadWallet('two','other-token');
  assert.equal(paths.length,5);
 }finally{globalThis.fetch=original;}
});
