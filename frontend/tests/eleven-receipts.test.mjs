import test from 'node:test';import assert from 'node:assert/strict';
import {PGlite}from'@electric-sql/pglite';
import{audioFixture,owner,sound,audioPath}from'./helpers/load-audio-module.mjs';
const input={ownerId:owner,soundId:sound,operation:'tts',idempotencyId:'operation',providerHistoryId:'history-1',r2Paths:[audioPath]};
test('primary-key upsert works with the existing partial idempotency index',async()=>{
 const db=new PGlite();await db.exec('create table receipts(id uuid primary key,idempotency_id text,provider_deleted boolean default false);create unique index key on receipts(idempotency_id) where not provider_deleted;');
 await db.query('insert into receipts(id,idempotency_id) values ($1,$2) on conflict (id) do update set idempotency_id=excluded.idempotency_id',[sound,'operation']);await db.close();
 const f=audioFixture();await f.receipts.insertReceipt(input);f.rows[0].provider_deleted=true;await f.receipts.insertReceipt(input);assert.equal(f.rows.length,1);assert.equal(f.rows[0].provider_deleted,true);
});
test('response IDs survive staging and finalization; only durable files are required',async()=>{
 const f=audioFixture();const metadata=f.receipts.providerResponseMetadata(new Response(null,{headers:{'history-item-id':'history-1','request-id':'request-1'}}));
 await f.receipts.stageReceipt({...input,...metadata});assert.equal(f.rows.length,0);
 await f.receipts.insertReceipt({...input,providerHistoryId:undefined});assert.equal(f.rows[0].provider_history_id,'history-1');assert.equal(f.rows[0].provider_request_id,'request-1');
 const journal=await f.receipts.readReceipt(owner,f.receipts.receiptId(owner,'operation'));assert.equal(journal.ready,true);assert.equal(journal.assets[0].bytes,14);assert.deepEqual(journal.input.r2Paths,[audioPath]);
});
test('a failed database write leaves a durable journal that recovery can sync',async()=>{
 const f=audioFixture();f.failDatabase=true;await assert.rejects(f.receipts.insertReceipt(input),/offline/);assert.equal(f.rows.length,0);f.failDatabase=false;assert.equal(await f.cleanup.recoverReceiptOutbox(),1);assert.equal(f.rows.length,1);
});
test('missing, empty and foreign-owner R2 assets cannot authorize deletion',async()=>{
 for(const path of [audioPath+'missing','r2:audio/background-sounds/another-owner/audio.m4a']){const f=audioFixture();await assert.rejects(f.receipts.insertReceipt({...input,r2Paths:[path]}));assert.equal(f.rows.length,0);}
 const f=audioFixture();await assert.rejects(f.receipts.insertReceipt({...input,r2Paths:[]}));f.objects.set(audioPath,Buffer.alloc(0));await assert.rejects(f.receipts.insertReceipt(input),/empty/);
});
for(const status of [204,404,403,500])test(`cleanup sends DELETE directly and handles HTTP ${status}`,async t=>{
 const f=audioFixture();await f.receipts.insertReceipt(input);const old=process.env.ELEVENLABS_API_KEY;process.env.ELEVENLABS_API_KEY='test-key';t.after(()=>{if(old===undefined)delete process.env.ELEVENLABS_API_KEY;else process.env.ELEVENLABS_API_KEY=old;});
 const methods=[];t.mock.method(globalThis,'fetch',async(url,options)=>{methods.push(options.method);return new Response(null,{status});});
 assert.equal(await f.cleanup.processProviderCleanup(),status===204||status===404?1:0);assert.deepEqual(methods,['DELETE']);assert.equal(f.rows[0].provider_deleted,status===204||status===404);
});
test('same-size corruption is detected before any provider request',async t=>{
 const f=audioFixture();await f.receipts.insertReceipt(input);f.objects.set(audioPath,Buffer.from('corrupted file'));t.mock.method(globalThis,'fetch',()=>{throw Error('must not call provider');});assert.equal(await f.cleanup.processProviderCleanup(),0);assert.match(f.rows[0].provider_delete_error,/verification failed/);assert.equal(f.rows[0].provider_deleted,false);
});
test('pending journals and audio with no history ID never enter provider cleanup',async t=>{
 const f=audioFixture();await f.receipts.stageReceipt(input);assert.equal(await f.cleanup.recoverReceiptOutbox(),0);await f.receipts.insertReceipt({...input,providerHistoryId:undefined,idempotencyId:'no-history'});t.mock.method(globalThis,'fetch',()=>{throw Error('must not call provider');});assert.equal(await f.cleanup.processProviderCleanup(),0);
});
test('journal recovery restores automatic music briefs after a database outage',async()=>{
 const f=audioFixture();f.failDatabase=true;await assert.rejects(f.receipts.insertReceipt({...input,soundId:undefined,operation:'music',idempotencyId:'music',catalogue:{kind:'music',name:'Piano',brief:'Soft calm piano',originalPrompt:'Original piano prompt',duration:30}}));
 f.failDatabase=false;await f.cleanup.recoverReceiptOutbox();assert.equal(f.catalogued[0].brief,'Soft calm piano');assert.equal(f.catalogued[0].originalPrompt,'Original piano prompt');assert.equal(f.catalogued[0].receiptId,f.rows[0].id);
});

test('fal receipts can never trigger ElevenLabs deletion even if an erroneous history ID is present',async t=>{
 const f=audioFixture();await f.receipts.insertReceipt({...input,provider:'fal'});t.mock.method(globalThis,'fetch',()=>{throw Error('Fal jobs must not enter ElevenLabs cleanup');});assert.equal(await f.cleanup.processProviderCleanup(),0);assert.equal(f.rows[0].provider_deleted,false);
});
