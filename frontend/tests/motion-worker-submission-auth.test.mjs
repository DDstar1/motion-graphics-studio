import test from 'node:test';import assert from 'node:assert/strict';
import{loadAudioModule}from'./helpers/load-audio-module.mjs';
function fixture(t,image=Buffer.from('asset')){
 const saved={key:process.env.VASTAI_API_KEY,endpoint:process.env.VAST_MOTION_ENDPOINT_ID};process.env.VASTAI_API_KEY='test-account';process.env.VAST_MOTION_ENDPOINT_ID='12';t.after(()=>{for(const [name,value]of[['VASTAI_API_KEY',saved.key],['VAST_MOTION_ENDPOINT_ID',saved.endpoint]])if(value===undefined)delete process.env[name];else process.env[name]=value;});
 const calls=[];
 const db={async rpc(){return {data:{instance_id:7,rental_pending:false}};},from(table){let inserted;const q={insert(row){inserted=row;return q;},update(){return q;},select(){return q;},eq(){return q;},gt(){return q;},maybeSingle:async()=>({data:{endpoint_id:12}}),single:async()=>({data:inserted?{id:inserted.id}:{narration_manifest:{duration:3}}}),then(a,b){return Promise.resolve({data:null,error:null}).then(a,b);}};return q;}};
 const worker={id:7,label:'clipweave-motion:12',actual_status:'running',public_ipaddr:'203.0.113.7',ports:{'8000/tcp':[{HostPort:'1234'}]},extra_env:[['MOTION_WORKER_API_KEY','instance-key']]};
 t.mock.method(globalThis,'fetch',async(url,options={})=>{
  const u=new URL(url);calls.push({url:String(url),method:options.method??'GET',authorization:options.headers?.Authorization,body:options.body ? JSON.parse(options.body) : undefined});
  if(u.hostname==='console.vast.ai'){
   if(u.pathname==='/api/v0/endptjobs/12/')return Response.json({result:{api_key:'endpoint-key'}});
   if(u.pathname==='/api/v1/instances/')return Response.json({instances:[worker],next_token:null});
   throw Error('Must not rent or delete an instance');
  }
  assert.equal(u.hostname,'203.0.113.7');
  if(u.pathname==='/healthz')return Response.json({ok:true,service:'motion-graphics-worker-vast'});
  if(u.pathname==='/readyz')return Response.json({detail:'Not Found'},{status:404});
  assert.equal(options.headers.Authorization,'Bearer instance-key');
  if(u.pathname==='/v1/jobs/__authentication_probe__')return Response.json({detail:'Job not found'},{status:404});
  if(u.pathname==='/v1/jobs'&&options.method==='POST')return Response.json({job_id:'job-1'},{status:202});
  if(u.pathname==='/v1/jobs/job-1')return Response.json({status:'completed',progress:100});
  throw Error('Unexpected worker request');
 });
 const api=loadAudioModule('motion-graphics-worker.ts',{'./admin.ts':{adminClient:()=>db},'./motion-graphics.ts':{zipFiles:()=>({bytes:Buffer.from('archive'),sha256:'checksum'})},'./video-storage.ts':{r2MediaPath:key=>'r2:'+key,signedVideoUpload:async()=>'/signed-output',uploadMedia:async()=>{},downloadMediaBounded:async()=>image}});
 return {api,calls};
}
test('submission and polling use the authenticated instance key after an endpoint key change',async t=>{
 const {api,calls}=fixture(t);const result=await api.submitMotionRender({owner:'owner',projectId:'project',revision:1,repairAttempt:0,files:[],narrationPath:null,references:[],instruction:'',words:[],plan:{scenes:[]}});
 assert.equal(result.jobId,'job-1');assert.equal((await api.pollWorker('job-1','http://203.0.113.7:1234')).status,'completed');
 assert.equal(calls.filter(c=>c.method==='POST').length,1);assert.equal(calls.some(c=>['PUT','DELETE'].includes(c.method)),false);
 assert.deepEqual(calls.find(c=>c.method==='POST').body.render_props.references,[]);
});
test('render submission supplies iterable reference records and bundled paths, not a dictionary',async t=>{
 const sharp=(await import('sharp')).default;
 const image=await sharp({create:{width:1,height:1,channels:3,background:'#ffffff'}}).png().toBuffer();
 const {api,calls}=fixture(t,image);
 await api.submitMotionRender({owner:'owner',projectId:'project',revision:1,repairAttempt:0,files:[],narrationPath:null,references:[{id:'logo',storagePath:'r2:private-logo'}],instruction:'',words:[],plan:{scenes:[]}});
 const refs=calls.find(c=>c.method==='POST').body.render_props.references;
 assert.deepEqual(refs,[{id:'logo',file:'assets/ref-logo.webp',assetPath:'assets/ref-logo.webp'}]);
 assert.deepEqual(refs.filter(ref=>ref.id==='logo').map(ref=>ref.file),['assets/ref-logo.webp']);
});
test('polling refuses a saved URL that is not in owned endpoint inventory',async t=>{
 const {api,calls}=fixture(t);await assert.rejects(api.pollWorker('job-1','http://unowned-host:8000'),/unavailable/);assert.equal(calls.some(c=>c.url.includes('unowned-host')),false);assert.equal(calls.some(c=>c.method!=='GET'),false);
});
