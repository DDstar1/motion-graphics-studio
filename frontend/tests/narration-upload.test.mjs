import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { ElevenLabsError } from '../src/lib/elevenlabs.ts';
import * as narrationPresets from '../src/lib/narration-presets.ts';
import * as planOptions from '../src/lib/motion-plan-options.ts';
import * as pipeline from '../src/lib/motion-pipeline-state.ts';
import { whisperWordsToNarration, whisperResponseSchema } from '../src/lib/server/narration-timing.ts';
import { ELEVEN_UNAVAILABLE } from '../src/lib/narration-workflow.ts';
const require = createRequire(import.meta.url);
const owner = '10000000-0000-4000-8000-000000000001';
const project = '20000000-0000-4000-8000-000000000002';
const otherProject = '40000000-0000-4000-8000-000000000004';
const soundId = '30000000-0000-4000-8000-000000000003';
function load(path, deps) {
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  const FalAudioError = class extends Error { constructor(m, s=503){super(m);this.name='FalAudioError';this.status=s;} get confirmedRejection(){return this.status===402||this.status===422;} };
  const falDefault = { FalAudioError, falGenerateAudio: async()=>({}), falDownloadAudio: async()=>Buffer.alloc(100), falQueueSubmit: async()=>({}), falQueuePoll: async()=>({}) };
  new Function('require', 'module', 'exports', code)(name => name === 'server-only' ? {} : name === '@/lib/motion-plan-options' ? planOptions : name === '@/lib/motion-pipeline-state' ? pipeline : name === '@/lib/elevenlabs' ? { ElevenLabsError } : name === '@/lib/narration-workflow' ? { ELEVEN_UNAVAILABLE } : deps[name] ?? (name === '@/lib/server/fal-audio' || name === './fal-audio.ts' || name === './fal-audio' ? falDefault : require(name)), module, module.exports);
  return module.exports;
}
function database(rows) {
  return { from() {
    const filters = []; let patch, removing = false;
    const chain = {
      select() { return chain; }, eq(k, v) { filters.push([k, v]); return chain; },
      delete() { removing = true; return chain; },
      update(value) { patch = value; return chain; },
      async maybeSingle() { return result(); }, async single() { return result(); },
      then(resolve, reject) { return Promise.resolve(result()).then(resolve, reject); },
    };
    function result() { const row = rows.find(row => filters.every(([k, v]) => row[k] === v)); if (row && patch) Object.assign(row, patch); if (row && removing) rows.splice(rows.indexOf(row), 1); return { data: row ?? null, error: null }; }
    return chain;
  }, async rpc(_, args) { rows.push({ id: args.p_id, owner_id: args.p_owner, name: args.p_name, byte_size: args.p_byte_size,
    upload_path: `r2:audio/background-uploads/${owner}/${args.p_id}/source`, status: 'pending', created_at: new Date().toISOString() }); return { data: true }; } };
}
function uploadFixture() {
  const rows = [], objects = new Map(); let normalizedCalls = 0, duration = 2;
  const db = database(rows);
  const api = load('../src/app/api/motion-graphics/narration-upload/route.ts', {
    '../shared': { checkOrigin(request) { if (request.headers.get('origin') !== 'http://localhost') throw Error('ORIGIN_INVALID'); },
      async authorizedProject(request, id) { if (request.headers.get('authorization') !== 'Bearer test') throw Error('AUTH_REQUIRED'); if (![project, otherProject].includes(id)) throw Error('PROJECT_NOT_FOUND'); return { db, user: { id: owner } }; },
      apiError: error => Response.json({ error: error.message }, { status: 400 }) },
    '@/lib/server/background-sounds': { BACKGROUND_SOUNDS_TABLE: 'sounds', BACKGROUND_SOUND_CHUNK_SIZE: 3, clearAbandonedSoundUploads: async () => {} },
    '@/lib/server/normalize-background-audio': { normalizeBackgroundAudio: async bytes => { normalizedCalls++; assert.equal(Buffer.from(bytes).toString(), 'audio'); return { bytes, duration }; } },
    '@/lib/server/video-storage': { uploadMedia: async (path, bytes) => objects.set(path, bytes),
      downloadMediaBounded: async (path, max) => { const bytes = objects.get(path); if (!bytes || bytes.length > max) throw Error('Missing or oversized'); return bytes; },
      deleteMedia: async paths => paths.forEach(path => objects.delete(path)), signedMediaUrl: async () => '/private-audio' },
    '@/lib/server/sound-paths': { soundUploadPaths: path => [path, `${path}.scope.json`, `${path}.part-0`, `${path}.part-1`] },
    '@/lib/server/sound-eviction': { makeRoomForGeneratedSounds: async () => 0 },
  });
  function req(method, body, query = '') { return new Request(`http://localhost/api/motion-graphics/narration-upload${query}`, { method,
    headers: { authorization: 'Bearer test', origin: 'http://localhost' }, body: typeof body === 'string' ? body : JSON.stringify(body) }); }
  async function reserve() { const r = await api.POST(req('POST', { action: 'reserve', projectId: project, name: 'Narration', byteSize: 5 })); assert.equal(r.status, 200); return (await r.json()).soundId; }
  async function chunk(id, index, bytes, projectId = project) { return api.PUT(req('PUT', bytes, `?projectId=${projectId}&soundId=${id}&index=${index}`)); }
  async function complete(id) { return api.POST(req('POST', { action: 'complete', projectId: project, soundId: id })); }
  return { api, rows, objects, req, reserve, chunk, complete, get normalizedCalls() { return normalizedCalls; }, set duration(value) { duration = value; } };
}
test('private chunked upload normalizes the entire recording and completion can be retried', async () => {
  const f = uploadFixture(), id = await f.reserve();
  assert.equal((await f.chunk(id, 0, 'aud')).status, 200); assert.equal((await f.chunk(id, 1, 'io')).status, 200);
  const r = await f.complete(id); assert.equal(r.status, 200); assert.equal((await r.json()).sound.audioUrl, '/private-audio');
  assert.equal(f.rows[0].status, 'ready'); assert.equal(f.normalizedCalls, 1);
  assert.equal((await f.complete(id)).status, 200); assert.equal(f.normalizedCalls, 1);
  assert.equal((await f.chunk(id, 0, 'aud')).status, 400);
});
test('upload cannot be used in another project and oversized chunks are rejected before storage', async () => {
  const f = uploadFixture(), id = await f.reserve();
  assert.equal((await f.chunk(id, 0, 'aud', otherProject)).status, 400);
  assert.equal((await f.chunk(id, 0, 'too large')).status, 413);
  assert.equal(f.objects.size, 1);
});
test('missing chunks and recordings over five minutes cannot become ready', async () => {
  const f = uploadFixture(), id = await f.reserve();
  assert.equal((await f.complete(id)).status, 400); assert.equal(f.rows[0].status, 'pending');
  await f.chunk(id, 0, 'aud'); await f.chunk(id, 1, 'io'); f.duration = 301;
  assert.equal((await f.complete(id)).status, 400); assert.equal(f.rows[0].status, 'pending');
});
test('upload requires authentication, origin and bounded file size', async () => {
  const f = uploadFixture();
  const body = { action: 'reserve', projectId: project, name: 'Narration', byteSize: 26 * 1024 * 1024 };
  assert.equal((await f.api.POST(f.req('POST', body))).status, 400); assert.equal(f.rows.length, 0);
  body.byteSize = 5;
  const r = new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body) });
  assert.equal((await f.api.POST(r)).status, 400);
});
function transcriptionFixture(whisperResponse) {
  const row = { id: soundId, owner_id: owner, status: 'ready', storage_path: 'audio', duration: 2, content_type: 'audio/mp4' };
  const objects = new Map([['audio', Buffer.from('original audio')]]); let calls = 0;
  const deps = {
    './admin.ts': { adminClient: () => database([row]) }, './elevenlabs-id.ts': {},
    './narration-catalog.ts': {}, './narration-timing.ts': {whisperWordsToNarration,whisperResponseSchema}, '../narration-presets.ts': narrationPresets, './elevenlabs-budget.ts': {}, './sound-eviction.ts': {},
    './background-sounds.ts': { BACKGROUND_SOUNDS_TABLE: 'sounds', soundForClient: async r => ({ id: r.id }) },
    './normalize-background-audio.ts': {},
    './video-storage.ts': { downloadMediaBounded: async path => { if (!objects.has(path)) throw Error('Not found'); return objects.get(path); }, uploadMedia: async (path, bytes) => objects.set(path, bytes), signedMediaUrl: async () => 'https://signed.example.com/audio', deleteMedia: async () => {} },
    '../elevenlabs.ts': { ElevenLabsError: class extends Error {} }, '../narration-workflow.ts': { spokenTextIdentity: t => t.trim() },
    './eleven-receipts.ts': { insertReceipt: async () => {}, stageReceipt: async () => {} },
    './fal-audio.ts': { FalAudioError: class extends Error { constructor(m,s=503){super(m);this.status=s;} }, falGenerateAudio: async () => { calls++; return whisperResponse; }, falDownloadAudio: async () => Buffer.alloc(100) },
  };
  return { api: load('../src/lib/server/narration-audio.ts', deps), row, objects, get calls() { return calls; } };
}
const whisperTranscription = { text: 'Hello world!', chunks: [
 { text: 'Hello', timestamp:[0,0.7] }, { text:'world!', timestamp:[0.8,1.9] },
] };
test('Whisper transcribes audio, preserves word offsets and reuses saved project timing', async () => {
  const f = transcriptionFixture(whisperTranscription);
  const result = await f.api.transcribeVoiceover(owner, project, soundId);
  assert.equal(result.transcription, 'Hello world!'); assert.equal(result.manifest.duration, 2);
  assert.deepEqual(result.manifest.words.map(w => [w.from, w.to]), [[0, 5], [6, 11]]);
  await f.api.transcribeVoiceover(owner, project, soundId); assert.equal(f.calls, 1);
  await f.api.transcribeVoiceover(owner, otherProject, soundId); assert.equal(f.calls, 2);
});
test('silence, empty words and oversized duration are rejected', async () => {
  for (const response of [{ text: '', chunks: null }, { text: 'Hello', chunks: [] }]) {
    const f = transcriptionFixture(response); await assert.rejects(f.api.transcribeVoiceover(owner, project, soundId));
  }
  const f = transcriptionFixture(whisperTranscription); f.row.duration = 301;
  await assert.rejects(f.api.transcribeVoiceover(owner, project, soundId)); assert.equal(f.calls, 0);
});
test('failed pending uploads can be removed without deleting a saved recording', async () => {
  const f = uploadFixture(), id = await f.reserve(); await f.chunk(id, 0, 'aud');
  const r = await f.api.DELETE(f.req('DELETE', { projectId: project, soundId: id }));
  assert.equal(r.status, 200); assert.equal(f.rows.length, 0); assert.equal(f.objects.size, 0);
  const ready = await f.reserve(); await f.chunk(ready, 0, 'aud'); await f.chunk(ready, 1, 'io'); await f.complete(ready);
  assert.equal((await f.api.DELETE(f.req('DELETE', { projectId: project, soundId: ready }))).status, 409);
  assert.equal(f.rows[0].status, 'ready');
});
test('prepare uses uploaded audio timing and never generates a replacement voice', async () => {
  let saved, planning, transcriptions = 0;
  const manifest = {text:'Hello world!',duration:2,words:[{text:'Hello',start:0,end:.7,from:0,to:5},{text:'world!',start:.8,end:1.9,from:6,to:12}]};
  const db = {from() { return { select() { return {eq() { return this; }, maybeSingle: async () => ({data:null})}; },
    async upsert(value) { saved = value; return {}; } }; }};
  const api = load('../src/app/api/motion-graphics/prepare/route.ts', {
    '../shared': {checkOrigin() {},authorizedProject:async()=>({db,user:{id:owner},project:{story:'A launch'},references:[]}),apiError:error=>Response.json({error:error.message},{status:400})},
    '@/lib/server/narration-audio': {createNarrationAudio:async()=>{throw Error('Must not generate another voice');},readNarrationManifest:async()=>manifest,
      transcribeVoiceover:async(o,p,id)=>{ assert.equal(o,owner);assert.equal(p,project);assert.equal(id,soundId); transcriptions++;return{sound:{id},manifest,transcription:manifest.text}; }},
    '@/lib/server/motion-graphics': {makeCreativePlan:async args=>{ planning = args;return {title:'Launch',scenes:[]}; }},
  });
  const response = await api.POST(new Request('http://localhost/api/motion-graphics/prepare',{method:'POST',body:JSON.stringify({projectId:project,voiceoverSoundId:soundId,confirmed:true})}));
  assert.equal(response.status,200);assert.equal(transcriptions,1);
  assert.deepEqual(planning.renderOptions,{backgroundAudioEnabled:true,animateScenes:false});assert.deepEqual(planning.words,manifest.words);assert.equal(planning.duration,2);assert.equal(saved.narration_sound_id,soundId);assert.equal(saved.voice_id,'voiceover');
});
test('changing render options replans with existing narration instead of buying a replacement voice',async()=>{
 let saved,planning,reads=0;
 const manifest={text:'Hello world',duration:2,words:[{text:'Hello',start:0,end:.8},{text:'world',start:1,end:2}]};
 const db={from(){return{select(){return{eq(){return this;},maybeSingle:async()=>({data:{narration_text:manifest.text,voice_id:'elevenlabs-turbo:Sarah',narration_sound_id:soundId}})};},upsert:async value=>{saved=value;return{};}};}};
 const api=load('../src/app/api/motion-graphics/prepare/route.ts',{
  '../shared':{checkOrigin(){},authorizedProject:async()=>({db,user:{id:owner},project:{story:'Ad'},references:[]}),apiError:e=>Response.json({error:e.message},{status:400})},
  '@/lib/server/narration-audio':{createNarrationAudio:async()=>{throw Error('Must reuse approved narration');},readNarrationManifest:async()=>{reads++;return manifest;}},
  '@/lib/server/motion-graphics':{makeCreativePlan:async value=>{planning=value;return{title:'Ad',scenes:[],renderOptions:value.renderOptions};}},
 });
 const response=await api.POST(new Request('http://localhost/api',{method:'POST',body:JSON.stringify({projectId:project,narration:manifest.text,voiceId:'elevenlabs-turbo:Sarah',backgroundAudioEnabled:false,animateScenes:false,confirmed:true})}));
 assert.equal(response.status,200);assert.equal(reads,1);assert.equal(saved.narration_sound_id,soundId);
 assert.deepEqual(planning.renderOptions,{backgroundAudioEnabled:false,animateScenes:false});
 assert.deepEqual(saved.creative_plan.renderOptions,planning.renderOptions);assert.equal((await response.json()).voiceId,'elevenlabs-turbo:Sarah');
});
test('unavailable animation is rejected before narration generation or transcription',async()=>{
 const api=load('../src/app/api/motion-graphics/prepare/route.ts',{
  '../shared':{checkOrigin(){},authorizedProject:async()=>({db:{},user:{id:owner},project:{story:'Ad'},references:[]})},
  '@/lib/server/fal-audio':{FalAudioError:class extends Error{},falBalance:async()=>0,falBalanceSufficient:()=>false},
  '@/lib/server/narration-audio':{},'@/lib/server/motion-graphics':{},
 });
 const response=await api.POST(new Request('http://localhost/api',{method:'POST',body:JSON.stringify({projectId:project,narration:'Hello',voiceId:'Roger',animateScenes:true,confirmed:true})}));
 assert.equal(response.status,503);assert.equal((await response.json()).code,'ANIMATED_BACKGROUNDS_UNAVAILABLE');
});
for (const uploaded of [false, true]) {
  for (const failure of [new ElevenLabsError('Credits exhausted',402),new ElevenLabsError(ELEVEN_UNAVAILABLE,503)]) {
    test(`quota failure gives an actionable ${uploaded?'transcription':'voice generation'} message (${failure.status})`,async()=>{
      const db = {from:()=>({select:()=>({eq(){return this;},maybeSingle:async()=>({data:null})})})};
      const api = load('../src/app/api/motion-graphics/prepare/route.ts',{
        '../shared':{checkOrigin(){},authorizedProject:async()=>({db,user:{id:owner},project:{story:'Launch'},references:[]}),apiError:()=>Response.json({error:'Unexpected'},{status:500})},
        '@/lib/server/narration-audio':{createNarrationAudio:async()=>{throw failure;},transcribeVoiceover:async()=>{throw failure;}},
        '@/lib/server/motion-graphics':{makeCreativePlan:async()=>{throw Error('Cannot plan without narration');}},
      });
      const r = await api.POST(new Request('http://localhost/api',{method:'POST',body:JSON.stringify({projectId:project,confirmed:true,...(uploaded?{voiceoverSoundId:soundId}:{narration:'Hello',voiceId:'voice'})})}));
      assert.equal(r.status,503);const body=await r.json();
      assert.equal(body.code,uploaded?'NARRATION_TRANSCRIPTION_UNAVAILABLE':'NARRATION_GENERATION_UNAVAILABLE');
      assert.match(body.error,uploaded?/recording is saved/:/Upload your recorded narration/);
    });
  }
}
for(const mode of ['generated','upload','visual'])test(`all image briefs are required before paid preparation (${mode})`,async()=>{
 const api=load('../src/app/api/motion-graphics/prepare/route.ts',{
  '../shared':{checkOrigin(){},authorizedProject:async()=>({user:{id:owner},db:{from(){throw Error('Must validate references first');}},project:{story:'Launch'},references:[{id:'image',description:'   '}]}),apiError:()=>Response.json({error:'Unexpected'},{status:500})},
  '@/lib/server/narration-audio':{createNarrationAudio:()=>{throw Error('Must not buy audio');},transcribeVoiceover:()=>{throw Error('Must not transcribe');}},'@/lib/server/motion-graphics':{},
 });
 const input={projectId:project,confirmed:true,...(mode==='upload'?{voiceoverSoundId:soundId}:mode==='visual'?{duration:30}:{narration:'Hello',voiceId:'voice'})};
 const r=await api.POST(new Request('http://localhost/api',{method:'POST',body:JSON.stringify(input)}));assert.equal(r.status,400);assert.equal((await r.json()).code,'REFERENCE_BRIEFS_REQUIRED');
});
test('linked-library image briefs are saved as project overrides without changing the library',async()=>{
 let saved;
 const {z}=require('zod');
 const api=load('../src/app/api/motion-graphics/references/route.ts',{
  '../shared':{checkOrigin(){},projectInput:z.object({projectId:z.uuid()}),authorizedProject:async()=>({store:{items:[],briefs:{},briefsIndex:'project/briefs.json',briefsEtag:null},references:[{id:soundId,description:''}]}),apiError:e=>Response.json({error:e.message},{status:500})},
  './storage':{imageBrief:z.string().trim().max(1000),previewImages:async()=>[]},
  '@/lib/server/video-storage':{writeMediaJsonVersion:async(path,data)=>{saved={path,data};return true;}},
 });
 const r=await api.PATCH(new Request('http://localhost/api',{method:'PATCH',body:JSON.stringify({projectId:project,id:soundId,description:'Use the logo on the final frame',previous:''})}));
 assert.equal(r.status,200);assert.equal(saved.path,'project/briefs.json');assert.equal(saved.data[soundId],'Use the logo on the final frame');assert.equal((await r.json()).referenceBriefs[soundId],saved.data[soundId]);
});
test('render API rejects missing image briefs before claiming credits or starting workers',async t=>{
 const oldKey=process.env.VASTAI_API_KEY,oldEndpoint=process.env.VAST_MOTION_ENDPOINT_ID;process.env.VASTAI_API_KEY='test';process.env.VAST_MOTION_ENDPOINT_ID='1';t.after(()=>{if(oldKey===undefined)delete process.env.VASTAI_API_KEY;else process.env.VASTAI_API_KEY=oldKey;if(oldEndpoint===undefined)delete process.env.VAST_MOTION_ENDPOINT_ID;else process.env.VAST_MOTION_ENDPOINT_ID=oldEndpoint;});
 const api=load('../src/app/api/motion-graphics/render/route.ts',{
  '../shared':{checkOrigin(){},authorizedProject:async()=>({user:{id:owner},project:{story:'Launch'},references:[{id:'image',description:''}]}),apiError:()=>Response.json({error:'Unexpected'},{status:500})},
  '@/lib/server/motion-graphics':{},'@/lib/server/motion-graphics-worker':{},'@/lib/server/admin':{adminClient:()=>{throw Error('Must reject before billing');}},'@/lib/server/billing-access':{},'@/lib/server/exchange-rate':{},
 });
 const response=await api.POST(new Request('http://localhost/api',{method:'POST',body:JSON.stringify({projectId:project})}));assert.equal(response.status,400);assert.equal((await response.json()).code,'REFERENCE_BRIEFS_REQUIRED');
});
