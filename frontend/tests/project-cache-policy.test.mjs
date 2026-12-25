import test from 'node:test';
import assert from 'node:assert/strict';
import {projectCacheNamespaces} from '../src/lib/project-cache-policy.ts';
test('new Vast copies never contact a legacy RunPod volume',()=>{
 assert.deepEqual(projectCacheNamespaces('u','p',['u:p:0'],[],'vast'),{r2:['u:p:0'],volume:[]});
});
test('recorded profile/adapter caches use the original provider and reject another project',()=>{
 const actual='u:p:0:standard:realism-people-v1:natural-v2';
 const result=projectCacheNamespaces('u','p',['u:p:0'],[
  {cache_namespace:actual,runpod_job_id:'vast:direct:job'},
  {cache_namespace:'u:p:1:standard',runpod_job_id:'legacy-job'},
  {cache_namespace:'another:project:0',runpod_job_id:'vast:direct:foreign'},
 ],'vast');
 assert.deepEqual(result.r2,[actual,'u:p:0']);assert.deepEqual(result.volume,['u:p:1:standard','u:p:0']);
});
