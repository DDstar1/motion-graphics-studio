import test from 'node:test';
import assert from 'node:assert/strict';
import {signedVideoDownload} from '../src/lib/server/video-storage.ts';

test('download links use short-lived attachment headers on the trusted video object',async()=>{
 const values={VIDEO_R2_ENDPOINT:'https://storage.example.invalid',VIDEO_R2_ACCESS_KEY_ID:'fixture-key',VIDEO_R2_SECRET_ACCESS_KEY:'fixture-secret',VIDEO_R2_BUCKET:'fixture-videos'};
 const prior=Object.fromEntries(Object.keys(values).map(k=>[k,process.env[k]]));Object.assign(process.env,values);
 try {
  const url=new URL(await signedVideoDownload('r2:videos/owner/project/edits/clip/result.mp4','Private Review.mp4'));
  assert.equal(url.hostname,'storage.example.invalid');
  assert.match(url.pathname,/videos\/owner\/project\/edits\/clip\/result\.mp4$/);
  assert.equal(url.searchParams.get('X-Amz-Expires'),'300');
  assert.equal(url.searchParams.get('response-content-disposition'),'attachment; filename="Private-Review.mp4"');
  await assert.rejects(signedVideoDownload('r2:videos/../private.mp4','video.mp4'),/Invalid/);
 }finally{for(const key of Object.keys(values)){if(prior[key]===undefined)delete process.env[key];else process.env[key]=prior[key];}}
});
