import env from '@next/env';
import { writeFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { vastSearchParams } from '../src/lib/vast-startup-policy.ts';
env.loadEnvConfig(process.cwd());
const buildRun=process.env.WORKER_BUILD_RUN_ID ?? '';
if(!/^\d+$/.test(buildRun))throw Error('Invalid worker build run');
const buildRepository=process.env.WORKER_BUILD_REPOSITORY ?? 'DDstar1/Comfy__Video_Creator';
const run=await(await fetch('https://api.github.com/repos/'+buildRepository+'/actions/runs/'+buildRun)).json();
if(run.conclusion!=='success')throw Error('Worker build is not successful yet: '+run.status);
const repository=process.env.WORKER_IMAGE_REPOSITORY ?? 'ddstar1/comfyui_minimax_h3_extender',tag=process.env.WORKER_IMAGE_TAG ?? '';
if(!tag)throw Error('WORKER_IMAGE_TAG is required');
const token=await(await fetch('https://ghcr.io/token?service=ghcr.io&scope=repository:'+repository+':pull')).json();
const manifest=await fetch('https://ghcr.io/v2/'+repository+'/manifests/'+tag,{headers:{Authorization:'Bearer '+token.token,Accept:'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json'}});
const digest=manifest.headers.get('docker-content-digest');
if(!manifest.ok||!/^sha256:[a-f0-9]{64}$/.test(digest||''))throw Error('Published image digest unavailable');
const image='ghcr.io/'+repository+':'+tag+'@'+digest;
async function api(path,method='GET',body){
 const r=await fetch('https://console.vast.ai/api/v0/'+path,{method,headers:{Authorization:'Bearer '+process.env.VASTAI_API_KEY,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 const d=await r.json();if(!r.ok||d.success===false)throw Error('Vast '+method+' '+path+' failed: '+r.status);return d;
}
const groups=(await api('autojobs/')).results.filter(x=>[38350,40231].includes(Number(x.endpoint_id)));
if(groups.length!==2)throw Error('Expected both video worker groups');
const report=[];
for(const group of groups){
 const params=new URLSearchParams({select_cols:JSON.stringify(['*']),select_filters:JSON.stringify({hash_id:{eq:group.template_hash}})});
 const original=(await api('template/?'+params)).templates.find(x=>x.hash_id===group.template_hash);
 if(!original)throw Error('Current template not found');
 if(original.image===image){report.push({group:group.id,image,alreadyUpdated:true});continue;}
 const fields=['href','repo','env','onstart','jup_direct','ssh_direct','use_jupyter_lab','runtype','use_ssh','jupyter_dir','docker_login_repo','extra_filters','recommended_disk_space','private','desc','readme_visible','command','args_str'];
 const payload=Object.fromEntries(fields.filter(k=>original[k]!==undefined).map(k=>[k,original[k]]));
 if(typeof payload.extra_filters==='string')payload.extra_filters=JSON.parse(payload.extra_filters);
 Object.assign(payload,{name:'clipweave-'+(Number(group.endpoint_id)===40231?'enhanced':'standard')+'-'+tag,image,tag:digest.slice(7)});
 const created=await api('template/','POST',payload),template=created.template;
 if(!template?.hash_id||!template.id)throw Error('Created template identity missing');
 await api('autojobs/'+group.id+'/','PUT',{client_id:'me',autojob_id:group.id,template_hash:template.hash_id,template_id:template.id,search_params:vastSearchParams(group.search_query),launch_args:group.launch_args,gpu_ram:group.gpu_ram,endpoint_name:group.endpoint_name,endpoint_id:group.endpoint_id});
 const verified=(await api('autojobs/')).results.find(x=>x.id===group.id);
 if(verified?.template_hash!==template.hash_id)throw Error('Worker group readback failed');
 report.push({group:group.id,endpoint:group.endpoint_id,previousTemplate:group.template_hash,template:template.hash_id,image,priceCap:verified.search_query?.dph_total?.lte});
 console.log(JSON.stringify(report.at(-1)));
}
const admin=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY||process.env.SUPABASE_SERVICE_KEY,{auth:{persistSession:false}});
const active=await admin.from('comfyTR_render_jobs').select('id',{head:true,count:'exact'}).in('status',['submitting','queued','running']);
if(active.error)throw Error('Cannot verify active jobs before worker rollout');
const rolling=[];
const instanceResponse=await fetch('https://console.vast.ai/api/v1/instances/',{headers:{Authorization:'Bearer '+process.env.VASTAI_API_KEY}});
if(!instanceResponse.ok)throw Error('Cannot verify worker instances');
const instances=(await instanceResponse.json()).instances;
if(!Array.isArray(instances))throw Error('Worker instances unavailable');
if(active.count===0){
 for(const group of groups){
  if(!instances.some(x=>String(x.label||'').startsWith(group.endpoint_name+':'+group.endpoint_id+':'))){rolling.push({group:group.id,workersToUpdate:0});continue;}
  const r=await fetch('https://run.vast.ai/update_workers/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workergroup_id:group.id,api_key:process.env.VASTAI_API_KEY})});
  const d=await r.json();if(!r.ok||(!d.success&&!String(d.error_msg||'').startsWith('no workers found in workergroup')))throw Error('Rolling update failed for group '+group.id+': '+r.status);
  rolling.push({group:group.id,workersToUpdate:d.workers_to_update??0});
 }
}
console.log(JSON.stringify({rolling,activeJobs:active.count}));
writeFileSync(process.env.WORKER_ROLLOUT_REPORT ?? 'docs/performance/vast-startup-rollout-2026-10-10.json',JSON.stringify({buildRun:run.html_url,report,rolling,activeJobs:active.count,existingWorkers:active.count===0?'Rolling update requested with no active jobs':'Retained while jobs are active; new instances use the updated image'},null,2)+'\n');
