import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {renderAlert,deliverRenderAlert} from '../src/lib/render-notifications.ts';
const project={id:'20000000-0000-4000-8000-000000000002',title:'My project'},clip={title:'Clip 1'};
const at='2026-11-01T00:00:00Z';
const progress=(stage,extra={})=>({stage,started_at:at,updated_at:at,...extra});
test('all render phases produce clear stage alerts without per-step or percentage identities',()=>{
 const labels={image:'Preparing worker image',runtime:'Preparing worker software',downloading:'Preparing models',booting:'Starting GPU worker',handoff:'Connecting to GPU',starting:'Starting render',loading:'Loading models',sampling:'Rendering',finishing:'Finishing video',saving:'Saving'};
 for(const[stage,label]of Object.entries(labels)){
  const first=renderAlert(project,clip,{jobId:'job',status:'running',progress:progress(stage,{percent:10,step:1,total:8})});
  const later=renderAlert(project,clip,{jobId:'job',status:'running',progress:progress(stage,{percent:90,step:7,total:8})});
  assert.match(first.title,new RegExp(label));assert.equal(first.key,later.key);assert.equal(first.tag,later.tag);
 }
 assert.match(renderAlert(project,clip,{jobId:'job',status:'queued'}).title,/Looking for a GPU/);
 assert.match(renderAlert(project,clip,{jobId:'job',status:'completed'}).title,/clip is ready/);
 assert.equal(renderAlert(project,clip,{status:'preparing'}),null);
 const blocked=renderAlert(project,clip,{jobId:'job',status:'queued',progress:progress('handoff',{handoff_status:'storage_budget'})});
 assert.match(blocked.title,/Storage budget/);
 assert.equal(blocked.url,'/studio/projects/'+project.id+'?tab=clips');
});
test('failure messages expose clip context rather than private raw diagnostics',()=>{
 const event=renderAlert(project,clip,{jobId:'job',status:'failed',error:'secret credential and private signed URL'});
 assert.match(event.title,/needs attention/);assert.equal(event.body,'My project · Clip 1');
 assert.equal(JSON.stringify(event).includes('secret'),false);
});
function runtime(){const rows=new Map(),shown=[];let queue=Promise.resolve();return{rows,shown,value:{storage:{getItem:key=>rows.get(key),setItem:(key,value)=>rows.set(key,value)},show:async alert=>{shown.push(alert);},withLock:(_name,task)=>{const next=queue.then(task);queue=next.catch(()=>{});return next;}}};}
test('concurrent polls and tabs deliver a stage once; new stages and new jobs still alert',async()=>{
 const f=runtime(),event=renderAlert(project,clip,{jobId:'concurrent',status:'running',progress:progress('loading')});
 const result=await Promise.all([deliverRenderAlert('account-one',event,f.value),deliverRenderAlert('account-one',event,f.value)]);
 assert.equal(result.filter(Boolean).length,1);assert.equal(f.shown.length,1);
 await deliverRenderAlert('account-one',renderAlert(project,clip,{jobId:'concurrent',status:'running',progress:progress('sampling')}),f.value);
 await deliverRenderAlert('account-one',renderAlert(project,clip,{jobId:'another-job',status:'running',progress:progress('loading')}),f.value);
 await deliverRenderAlert('another-account',event,f.value);
 assert.equal(f.shown.length,4);
});
test('failed or disabled delivery does not claim success, and blocked storage still deduplicates in-session',async()=>{
 const event=renderAlert(project,clip,{jobId:'recoverable',status:'completed'}),f=runtime();
 assert.equal(await deliverRenderAlert('recover-account',event,{...f.value,canShow:()=>false}),false);
 assert.equal(await deliverRenderAlert('recover-account',event,{...f.value,show:async()=>false}),false);
 await assert.rejects(deliverRenderAlert('recover-account',event,{...f.value,show:async()=>{throw Error('Browser unavailable');}}));
 assert.equal(await deliverRenderAlert('recover-account',event,f.value),true);
 const storage={getItem(){throw Error('Disabled');},setItem(){throw Error('Disabled');}};
 const blocked={...f.value,storage};
 assert.equal(await deliverRenderAlert('blocked-account',event,blocked),true);
 assert.equal(await deliverRenderAlert('blocked-account',event,blocked),false);
});
test('service worker clicks only open owned-origin project pages and do not install a fetch cache',async()=>{
 const handlers={},opened=[],navigated=[];let focused=0,closed=0;
 const self={location:{origin:'https://www.clipweave.xyz'},addEventListener:(event,handler)=>handlers[event]=handler,
  clients:{matchAll:async()=>[{url:'https://www.clipweave.xyz/studio',navigate:async target=>navigated.push(target),focus:async()=>focused++}],openWindow:async target=>opened.push(target),claim:async()=>{}},skipWaiting:async()=>{}};
 vm.runInNewContext(await readFile(new URL('../public/render-notifications-sw.js',import.meta.url),'utf8'),{self,URL});
 assert.equal(handlers.fetch,undefined);assert.equal(handlers.push,undefined);
 let pending;const click=path=>handlers.notificationclick({notification:{data:{url:path},close:()=>closed++},waitUntil:promise=>pending=promise});
 click('https://attacker.test');assert.equal(pending,undefined);
 click('/studio/projects/'+project.id+'?tab=clips');await pending;
 assert.equal(focused,1);assert.equal(navigated[0],'https://www.clipweave.xyz/studio/projects/'+project.id+'?tab=clips');
 self.clients.matchAll=async()=>[];click('/studio/projects/'+project.id+'?tab=clips');await pending;
 assert.equal(opened.length,1);assert.equal(closed,3);
});
