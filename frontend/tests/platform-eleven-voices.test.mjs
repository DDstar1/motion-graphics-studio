import test from 'node:test';
import assert from 'node:assert/strict';
import {platformElevenMappings,isPlatformElevenReceipt} from '../src/lib/platform-eleven-voices.ts';
import {voiceDisplayName} from '../src/lib/voice-display.ts';
test('only an exact published platform conversion becomes a shared ElevenLabs identity',()=>{
 const platform=[{id:'p',name:'Callum, gentle Northern English lead',voice_description:'approved description'}];
 const row=(state,description='approved description')=>({runpod_job_id:'elevenlabs:'+JSON.stringify({version:1,...state}),voice_description:description});
 const rows=[row({voiceId:'private-clone'}),row({platformVoiceId:'p',voiceId:'forged'},'different description'),row({platformVoiceId:'p',voiceId:'shared'})];
 assert.deepEqual(platformElevenMappings(platform,rows,new Set(['private-clone','forged','shared'])),[{id:'shared',name:'Callum',platformVoiceId:'p'}]);
 assert.deepEqual(platformElevenMappings(platform,rows,new Set()),[]);
});
test('voice names omit description suffixes without truncating hyphenated names',()=>{
 assert.equal(voiceDisplayName('Roger – Laid-Back, Casual, Resonant'),'Roger');
 assert.equal(voiceDisplayName('Callum, gentle Northern English lead'),'Callum');
 assert.equal(voiceDisplayName('Anne-Marie'),'Anne-Marie');
});

test('platform conversions are separated from personal voice receipts',()=>{
 assert.equal(isPlatformElevenReceipt('elevenlabs:'+JSON.stringify({version:1,platformVoiceId:'p'})),true);
 assert.equal(isPlatformElevenReceipt('elevenlabs:'+JSON.stringify({version:1,voiceId:'private'})),false);
 assert.equal(isPlatformElevenReceipt('job-personal-qwen'),false);
 assert.equal(isPlatformElevenReceipt('elevenlabs:invalid'),false);
});
