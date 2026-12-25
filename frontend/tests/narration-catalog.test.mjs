import test from 'node:test';
import assert from 'node:assert/strict';

test('shared platform ElevenLabs voices expose their existing provider preview without private assets or paid calls',async()=>{
 const saved={...process.env},originalFetch=globalThis.fetch;
 Object.assign(process.env,{NEXT_PUBLIC_SUPABASE_URL:'https://catalog-test.supabase.co',SUPABASE_SERVICE_KEY:'test',SUPABASE_SERVICE_ROLE_KEY:'test',ELEVENLABS_API_KEY:'test'});
 delete process.env.ELEVENLABS_PUBLIC_VOICE_IDS;
 const calls=[];
 globalThis.fetch=async(raw,options={})=>{
  const url=new URL(raw);calls.push(url.pathname);assert.equal(options.method??'GET','GET');
  if(url.hostname==='api.elevenlabs.io'&&url.pathname==='/v1/voices')return Response.json({voices:[
   {voice_id:'shared-callum',name:'Callum',category:'generated',preview_url:'https://provider.test/callum.mp3'},
   {voice_id:'private',name:'Private clone',category:'cloned',preview_url:'https://provider.test/private.mp3'}
  ]});
  if(url.pathname.endsWith('/comfyTR_platform_voices'))return Response.json([{id:'platform-callum',name:'Callum, gentle lead',voice_description:'canonical'}]);
  if(url.pathname.endsWith('/comfyTR_user_voices'))return Response.json([{voice_description:'canonical',runpod_job_id:'elevenlabs:'+JSON.stringify({version:1,platformVoiceId:'platform-callum',voiceId:'shared-callum',candidates:[{path:'r2:audio/user/private-recording'}]})}]);
  throw Error('Unexpected request: '+url.pathname);
 };
 try{
  const {publicNarrationVoices}=await import('../src/lib/server/narration-catalog.ts');
  assert.deepEqual(await publicNarrationVoices(),[{id:'shared-callum',name:'Callum',platformVoiceId:'platform-callum',previewUrl:'https://provider.test/callum.mp3'}]);
  assert.equal(calls.length,3);
 }finally{globalThis.fetch=originalFetch;for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];Object.assign(process.env,saved);}
});
