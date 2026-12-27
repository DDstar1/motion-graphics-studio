import test from 'node:test';
import assert from 'node:assert/strict';
import {loadAudioModule} from './helpers/load-audio-module.mjs';
class FalAudioError extends Error {}
test('v4 preset identity restores legacy names without classifying old recordings as v4',async()=>{
 const{currentNarrationPresetId,isNarrationPresetId}=await import('../src/lib/narration-presets.ts');
 assert.equal(currentNarrationPresetId('elevenlabs-turbo:Sarah'),'elevenlabs-v4-turbo:Sarah');
 assert.equal(currentNarrationPresetId('elevenlabs-v4-turbo:Roger'),'elevenlabs-v4-turbo:Roger');
 for(const id of [null,undefined,'elevenlabs-turbo:unknown','private-clone'])assert.equal(currentNarrationPresetId(id),undefined);
 assert.equal(isNarrationPresetId('elevenlabs-turbo:Sarah'),false);
});
const api=loadAudioModule('narration-catalog.ts',{'./fal-audio.ts':{FalAudioError}});
test('Turbo catalogue works without ElevenLabs or database calls and lists no unsupported clones',async t=>{
 const before=process.env.FAL_API_KEY;process.env.FAL_API_KEY='configured';t.after(()=>{if(before===undefined)delete process.env.FAL_API_KEY;else process.env.FAL_API_KEY=before;});
 const r=await api.narrationCatalogue('owner');assert.equal(r.available,true);assert.equal(r.voices.length,22);
 assert.ok(r.voices.every(v=>v.id.startsWith('elevenlabs-v4-turbo:')&&v.previewUrl?.startsWith('/voices/v4-turbo/')));
 assert.equal(r.voices[0].name,'Roger');
 assert.deepEqual(r.voices.map(v=>v.name).sort(), 'Aria Roger Sarah Laura Charlie George Callum River Liam Charlotte Alice Matilda Will Jessica Eric Chris Brian Daniel Lily Rachel Bill Adam'.split(' ').sort());
 await assert.rejects(api.requirePublicNarrationVoice('kokoro:af_heart'),/Choose a new narrator/);
 assert.equal((await api.requirePublicNarrationVoice('elevenlabs-v4-turbo:Roger')).name,'Roger');
 await assert.rejects(api.requirePublicNarrationVoice('old-elevenlabs-id'),/Choose a new narrator/);
 await assert.rejects(api.requirePublicNarrationVoice('elevenlabs-v4-turbo:unknown'),/Choose a new narrator/);
 assert.deepEqual(await api.ownedNarrationVoices('owner'),[]);
});
test('unconfigured fal cannot advertise a usable ElevenLabs voice as fallback',async t=>{
 const before=process.env.FAL_API_KEY;delete process.env.FAL_API_KEY;t.after(()=>{if(before!==undefined)process.env.FAL_API_KEY=before;});
 assert.equal((await api.narrationCatalogue()).available,false);assert.deepEqual(await api.publicNarrationVoices(),[]);
 await assert.rejects(api.requirePublicNarrationVoice('elevenlabs-v4-turbo:Roger'),/unavailable/);
});

test('every public preset preview is a packaged, decodable MP3',async()=>{
 const{readFile}=await import('node:fs/promises');const{execFileSync}=await import('node:child_process');const{NARRATION_PRESETS}=await import('../src/lib/narration-presets.ts');
 for(const voice of NARRATION_PRESETS){const path=new URL('../public'+voice.previewUrl,import.meta.url);const bytes=await readFile(path);assert.ok(bytes.length>1000,voice.name);execFileSync('ffmpeg',['-v','error','-i',path.pathname,'-f','null','-']);}
});
