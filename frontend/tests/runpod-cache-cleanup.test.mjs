import test from 'node:test';
import assert from 'node:assert/strict';
import {deleteChainCache} from '../src/lib/server/runpod-volume.ts';
test('retired volume cleanup requires a successful valid account inventory', async () => {
 const original=globalThis.fetch, names=['RUNPOD_S3_STORAGE_ACCESS_KEY','RUNPOD_S3_STORAGE_API_KEY','RUNPOD_S3_VOLUME_ID','RUNPOD_S3_REGION','RUNPOD_ACCOUNT_API_KEY'];
 const saved=Object.fromEntries(names.map(n=>[n,process.env[n]]));
 Object.assign(process.env,{RUNPOD_S3_STORAGE_ACCESS_KEY:'test',RUNPOD_S3_STORAGE_API_KEY:'test',RUNPOD_S3_VOLUME_ID:'retired',RUNPOD_S3_REGION:'eu-ro-1',RUNPOD_ACCOUNT_API_KEY:'account-test'});
 try {
  for(const s of [{status:200,body:[],absent:true},{status:200,body:[{id:'another'}],absent:true},{status:200,body:[{id:'retired'}]},{status:401,body:[]},{status:200,body:{volumes:[]}},{status:200,body:[{}]}]) {
   const methods=[];
   globalThis.fetch=async(url,options)=>{
    methods.push(options.method??'GET');
    return String(url).startsWith('https://rest.runpod.io/')?Response.json(s.body,{status:s.status}):new Response('AccessDenied',{status:401});
   };
   if(s.absent)assert.equal(await deleteChainCache('owner:project:0'),0);
   else await assert.rejects(deleteChainCache('owner:project:0'),/Volume listing failed \(401\)/);
   assert.deepEqual(methods,['GET','GET']);
  }
 }finally{globalThis.fetch=original;for(const n of names){if(saved[n]===undefined)delete process.env[n];else process.env[n]=saved[n];}}
});
