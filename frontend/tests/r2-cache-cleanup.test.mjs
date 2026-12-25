import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {S3Client} from '@aws-sdk/client-s3';
import {deleteR2ChainCache} from '../src/lib/server/video-storage.ts';

test('Vast cache deletion paginates and deletes only the exact worker namespace',async()=>{
 const original=S3Client.prototype.send, saved={...process.env};
 Object.assign(process.env,{CLOUDFLARE_S3_API_ENDPOINT:'https://example.invalid',CLOUDFLARE_ACCESS_KEY_ID:'test',CLOUDFLARE_SECRET_ACCESS_KEY:'test',CLOUDFLARE_R2_BUCKET:'test'});
 const namespace='owner:project:0:standard:realism-people-v1:natural-v2';
 const prefix=`motion-context/v1/${createHash('sha256').update(namespace).digest('hex')}/`;
 const removed=[];let pages=0;
 S3Client.prototype.send=async function(command){
  if(command.constructor.name==='ListObjectsV2Command'){
   assert.equal(command.input.Prefix,prefix);pages++;
   return pages===1?{Contents:[{Key:prefix+'first'},{Key:'motion-context/v1/another-project/secret'}],NextContinuationToken:'next'}:{Contents:[{Key:prefix+'second'}]};
  }
  removed.push(...command.input.Delete.Objects.map(o=>o.Key));return {};
 };
 try {assert.equal(await deleteR2ChainCache(namespace),2);assert.deepEqual(removed,[prefix+'first',prefix+'second']);assert.equal(pages,2);}
 finally{S3Client.prototype.send=original;for(const k of ['CLOUDFLARE_S3_API_ENDPOINT','CLOUDFLARE_ACCESS_KEY_ID','CLOUDFLARE_SECRET_ACCESS_KEY','CLOUDFLARE_R2_BUCKET']){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}}
});
