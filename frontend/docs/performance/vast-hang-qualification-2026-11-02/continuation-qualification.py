import copy,hashlib,json,os,time
from pathlib import Path
from uuid import uuid4
import clipweave_canary as c
folder=Path('/workspace/qualification-code')
raw=(folder/'clipweave_canary_workflow.json').read_bytes()
base,digest,decoder=c.validate_workflow(raw,hashlib.sha256(raw).hexdigest(),True)
graph=copy.deepcopy(base)
graph['17']['inputs']['prompt_2']=['100',0]
clips=json.loads(graph['1']['inputs']['clips_json'])['clips']
second=copy.deepcopy(clips[0]);second.update(id='synthetic_cube_continuation',name='Synthetic cube continuation',seed=43)
clips.append(second);graph['1']['inputs']['clips_json']=json.dumps({'version':1,'clips':clips})
graph['2']['inputs']['filename_prefix']='clipweave-canary-continuation'
raw=json.dumps(graph,sort_keys=True).encode();_,digest,decoder=c.validate_workflow(raw,hashlib.sha256(raw).hexdigest(),True)
(folder/'continuation-reviewed-workflow.json').write_bytes(raw)
report={'status':'running','workflow_sha256':digest,'source_revision':json.loads((folder/'manifest.json').read_text())['revision'],'trials':[],'peaks':{},'actual_comfy_args':[]}
pid=int(Path('/tmp/comfyui.pid').read_text());report['actual_comfy_args']=[x.decode() for x in (Path('/proc')/str(pid)/'cmdline').read_bytes().split(b'\0') if x]
started=time.monotonic();deadline=started+480
cache_control=Path('/tmp/comfytr-h3-cache-root');previous=cache_control.read_bytes() if cache_control.exists() else None
namespace=Path('/workspace/clipweave-qualification')/('continuation-'+uuid4().hex)/'cache';namespace.mkdir(parents=True,mode=0o700)
active=False
try:
 c.ensure_isolated()
 queue=c.request('/queue');assert not queue.get('queue_running') and not queue.get('queue_pending')
 cache_control.write_text(str(namespace))
 for index in range(2):
  if index:
   clips[0]['validated']=True
   graph['1']['inputs']['clips_json']=json.dumps({'version':1,'clips':clips})
  data=json.dumps(graph,sort_keys=True).encode();c.validate_workflow(data,hashlib.sha256(data).hexdigest(),True)
  trialstart=time.monotonic();response=c.request('/prompt',{'prompt':graph,'client_id':'clipweave-synthetic-continuation'})
  assert response.get('prompt_id'),response
  active=True
  while True:
   assert time.monotonic()<deadline,'Continuation deadline exceeded'
   for key,value in c.metrics().items():
    if key in ['vram_used_mib','gpu_percent','comfy_rss_mib','power_watts'] and isinstance(value,(int,float)):report['peaks'][key]=max(report['peaks'].get(key,0),value)
   history=c.request('/history/'+response['prompt_id'])
   item=history.get(response['prompt_id'])
   if item:
    assert item.get('status',{}).get('status_str')!='error','Synthetic continuation execution failed'
    if item.get('status',{}).get('completed'):
     result=c.validate_outputs(item.get('outputs',{}));active=False;break
   time.sleep(1)
  manifest=json.loads((namespace/'chain_extender_1.json').read_text())
  count=len(manifest.get('segments',[]));assert count==index+1,(index,count)
  report['trials'].append({'index':index,'validated_predecessor':bool(index),'execution_seconds':time.monotonic()-trialstart,'segments':count,'output':result})
 report['status']='passed'
except Exception as error:
 report['status']='failed';report['failure_kind']=type(error).__name__
 if active:report['termination_confirmed']=c.stop_comfyui()
 raise
finally:
 if previous is None:cache_control.unlink(missing_ok=True)
 else:cache_control.write_bytes(previous)
 report['elapsed_seconds']=time.monotonic()-started
 c.atomic_report(folder/'continuation-report.json',report)
 print(json.dumps({k:report[k] for k in ['status','elapsed_seconds','trials','peaks']}),flush=True)
