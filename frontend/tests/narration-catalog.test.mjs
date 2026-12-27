import test from 'node:test';
import assert from 'node:assert/strict';
import {loadAudioModule} from './helpers/load-audio-module.mjs';
class FalAudioError extends Error {}
const api=loadAudioModule('narration-catalog.ts',{'./fal-audio.ts':{FalAudioError}});
test('Kokoro catalogue works without ElevenLabs or database calls and lists no unsupported clones',async t=>{
 const before=process.env.FAL_API_KEY;process.env.FAL_API_KEY='configured';t.after(()=>{if(before===undefined)delete process.env.FAL_API_KEY;else process.env.FAL_API_KEY=before;});
 const r=await api.narrationCatalogue('owner');assert.equal(r.available,true);assert.equal(r.voices.length,20);
 assert.ok(r.voices.every(v=>v.id.startsWith('kokoro:')));
 assert.equal((await api.requirePublicNarrationVoice('kokoro:af_heart')).name,'Heart (Female)');
 await assert.rejects(api.requirePublicNarrationVoice('old-elevenlabs-id'),/Choose a new narrator/);
 await assert.rejects(api.requirePublicNarrationVoice('kokoro:unknown'),/Choose a new narrator/);
 assert.deepEqual(await api.ownedNarrationVoices('owner'),[]);
});
test('unconfigured fal cannot advertise a usable ElevenLabs voice as fallback',async t=>{
 const before=process.env.FAL_API_KEY;delete process.env.FAL_API_KEY;t.after(()=>{if(before!==undefined)process.env.FAL_API_KEY=before;});
 assert.equal((await api.narrationCatalogue()).available,false);assert.deepEqual(await api.publicNarrationVoices(),[]);
 await assert.rejects(api.requirePublicNarrationVoice('kokoro:af_heart'),/unavailable/);
});
