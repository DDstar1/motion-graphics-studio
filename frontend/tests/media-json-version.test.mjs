import {createHash} from 'node:crypto';
import test from 'node:test';import assert from 'node:assert/strict';
import {loadAudioModule} from './helpers/load-audio-module.mjs';
function fixture(t,getEtag,headEtag){
 const before={...process.env};Object.assign(process.env,{VIDEO_R2_ENDPOINT:'https://r2.example.com',VIDEO_R2_ACCESS_KEY_ID:'test',VIDEO_R2_SECRET_ACCESS_KEY:'test',VIDEO_R2_BUCKET:'test'});
 t.after(()=>{for(const k of Object.keys(process.env))if(!(k in before))delete process.env[k];Object.assign(process.env,before);});
 const calls=[];class GetObjectCommand{constructor(input){this.input=input;}}class HeadObjectCommand{constructor(input){this.input=input;}}class PutObjectCommand{constructor(input){this.input=input;}}
 class S3Client{async send(cmd){calls.push(cmd);if(cmd instanceof GetObjectCommand)return{Body:{transformToString:async()=>'{"state":"queued"}'},ETag:getEtag,ContentLength:18};if(cmd instanceof HeadObjectCommand)return{ETag:headEtag};return{};}}
 const api=loadAudioModule('video-storage.ts',{'@aws-sdk/client-s3':{S3Client,GetObjectCommand,HeadObjectCommand,PutObjectCommand}});
 return{api,calls};
}
test('a transport-weakened single-part JSON ETag is verified against bytes before conditional write',async t=>{
 const tag='"'+createHash('md5').update('{"state":"queued"}').digest('hex')+'"';
 const f=fixture(t,'W/'+tag,'unused');const r=await f.api.readMediaJsonVersion('r2:audio/private.json');
 assert.equal(r.etag,tag);assert.equal(await f.api.writeMediaJsonVersion('r2:audio/private.json',{state:'completed'},r.etag),true);assert.equal(f.calls.at(-1).input.IfMatch,tag);
});
test('a weak ETag that does not match the actual bytes cannot authorize a conditional write',async t=>{
 const f=fixture(t,'W/"unverified-version"','unused');await assert.rejects(f.api.readMediaJsonVersion('r2:audio/private.json'),/unverifiable version/);assert.equal(f.calls.length,1);
});
test('strong GET ETags need no extra HEAD request',async t=>{
 const f=fixture(t,'"version-one"','unused');assert.equal((await f.api.readMediaJsonVersion('r2:audio/private.json')).etag,'"version-one"');assert.equal(f.calls.length,1);
});
