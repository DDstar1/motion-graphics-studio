import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHmac} from 'node:crypto';
import ts from 'typescript';
let sequence=0;
const owner='10000000-0000-4000-8000-000000000001',project='20000000-0000-4000-8000-000000000002';
const id='30000000-0000-4000-8000-000000000003',backendId='40000000-0000-4000-8000-000000000004';
async function fixture(){
 const row={id,owner_id:owner,project_id:project,clip_id:id,kind:'edit',backend_id:null,status:'submitting',
 payload:{sources:[{key:`videos/${owner}/${project}/original.mp4`}]},context:{background_sounds:[],storage_path:`r2:videos/${owner}/${project}/edits/${id}/out.mp4`}};
 let copies=0,commits=0;
 const db={from(){let patch,filters=[];const q={update(p){patch=p;return q;},select(){return q;},eq(k,v){filters.push(r=>r[k]===v);return q;},is(k,v){filters.push(r=>r[k]===v);return q;},in(k,vs){filters.push(r=>vs.includes(r[k]));return q;},
 single(){return done();},maybeSingle(){return done();},then(a,b){return done().then(a,b);}};async function done(){if(!filters.every(f=>f(row)))return{data:null,error:null};if(patch)Object.assign(row,patch);return{data:{...row},error:null};}return q;},
 async rpc(_name,args){commits++;Object.assign(row,{status:'completed',result:args.p_result});return{data:'completed',error:null};}};
 const key='processor-'+sequence++;globalThis[key]={
 './admin.ts':{adminClient:()=>db},'./video-storage.ts':{deleteMedia:async()=>{},copyProcessingOutput:async()=>{copies++;},processingObject:async()=>({key:'unused',etag:'etag',bytes:1})},
 '../background-sounds.ts':{normalizeSoundPlacements:()=>[]}};
 let code=ts.transpileModule(await readFile(new URL('../src/lib/server/video-processor.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
 code=code.replace(/import ["']server-only["'];\s*/g,'').replace(/import\s+(\{[^;]+?\})\s+from\s+["']([^"']+)["'];/g,(stmt,bindings,path)=>{
 if(path.startsWith('node:'))return stmt;
 if(path==='zod')return `import ${bindings} from ${JSON.stringify(new URL('../node_modules/zod/index.js',import.meta.url).href)};`;
 return `const ${bindings.replace(/\bas\b/g,':')}=globalThis[${JSON.stringify(key)}][${JSON.stringify(path)}];`;
 });
 const api=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
 process.env.VIDEO_PROCESSING_ENABLED='true';process.env.VIDEO_PROCESSING_URL='https://processor.example';process.env.VIDEO_PROCESSING_API_KEY='x'.repeat(64);
 return {api,row,get copies(){return copies;},get commits(){return commits;}};
}
const receipt=(status='queued')=>({id:backendId,status,progress:status,result:status==='completed'?{
 key:`videos/${owner}/${project}/processing/${backendId}/50000000-0000-4000-8000-000000000005.mp4`,bytes:10,duration:2,original_duration:3,
 removed:[{start:1,end:2}],source_keys:[`videos/${owner}/${project}/original.mp4`],content_type:'video/mp4'}:null});
test('lost acknowledgement keeps intent and retries exactly the same idempotency identity',async(t)=>{
 const f=await fixture();let calls=0,keys=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{calls++;keys.push(opts.headers['Idempotency-Key']);if(calls===1)throw new TypeError('network lost');return Response.json(receipt());});
 assert.equal((await f.api.refreshProcessing({...f.row})).status,'submitting');
 const result=await f.api.refreshProcessing({...f.row});assert.equal(result.status,'queued');assert.equal(result.backend_id,backendId);
 assert.deepEqual(keys,[id,id]);assert.equal(f.copies,0);
});
test('completion reads the authenticated backend receipt and repeated notifications never reapply it',async(t)=>{
 const f=await fixture();t.mock.method(globalThis,'fetch',async()=>Response.json(receipt('completed')));
 const completed=await f.api.refreshProcessing({...f.row});assert.equal(completed.status,'completed');
 await f.api.refreshProcessing(completed);assert.equal(f.commits,1);assert.equal(f.copies,1);
});
test('foreign output scope and substituted source keys are rejected before any copy or commit',async(t)=>{
 const f=await fixture();let value=receipt('completed');value.result.key=value.result.key.replace(owner,backendId);
 t.mock.method(globalThis,'fetch',async()=>Response.json(value));await assert.rejects(f.api.refreshProcessing({...f.row}),/Invalid processing result/);
 value=receipt('completed');value.result.source_keys=['another-owner'];await assert.rejects(f.api.refreshProcessing({...f.row}),/Invalid processing result/);
 assert.equal(f.copies,0);assert.equal(f.commits,0);
});
test('callbacks require a fresh signature over the exact body',async()=>{
 const f=await fixture();process.env.VIDEO_PROCESSING_CALLBACK_SECRET='k'.repeat(64);
 const timestamp=String(Math.floor(Date.now()/1000)),body='{}';const sign=createHmac('sha256','k'.repeat(64)).update(timestamp+'.'+body).digest('hex');
 assert.equal(f.api.verifyProcessingCallback(body,timestamp,sign),true);
 assert.equal(f.api.verifyProcessingCallback('{"extra":1}',timestamp,sign),false);
 assert.equal(f.api.verifyProcessingCallback(body,String(Number(timestamp)-301),sign),false);
 assert.equal(f.api.verifyProcessingCallback(body,timestamp,'invalid'),false);
});

test('processor caption contract excludes website-only cue IDs without losing wording or timing',async()=>{
 const f=await fixture();assert.deepEqual(f.api.processingSubtitles({enabled:true,position:'bottom',portrait:false,
 cues:[{id:'caption-0',text:'Exact approved words.',start:0,end:2}]}),{enabled:true,position:'bottom',portrait:false,
 cues:[{text:'Exact approved words.',start:0,end:2}]});
});
