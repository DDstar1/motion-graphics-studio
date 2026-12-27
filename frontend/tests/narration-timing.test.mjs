import test from 'node:test';import assert from 'node:assert/strict';
import {whisperWordsToNarration as align,whisperResponseSchema} from '../src/lib/server/narration-timing.ts';
const chunk=(text,start,end)=>({text,timestamp:[start,end]});
test('real Whisper chunks retain positive word intervals and punctuation stays between offsets',()=>{
 const r=align({text:'Hello world!',chunks:[chunk('Hello',0,.7),chunk('world!',.8,1.9)]},'Hello world!',2);
 assert.deepEqual(r.map(w=>[w.start,w.end,w.from,w.to]),[[0,.7,0,5],[.8,1.9,6,11]]);
});
test('numeric normalization anchors approved wording and does not skip repeated words',()=>{
 const script='Save twenty dollars. Save your time.';
 const r=align({text:'Save 20 dollars. Save your time.',chunks:[chunk('Save',0,.3),chunk('20',.3,.7),chunk('dollars.',.7,1),chunk('Save',1.1,1.4),chunk('your',1.4,1.7),chunk('time.',1.7,2)]},script,2);
 assert.deepEqual(r.map(w=>w.text),['Save','twenty','dollars','Save','your','time']);assert.ok(r.every(w=>w.end>w.start&&script.slice(w.from,w.to)===w.text));
});
test('null chunks, silence, wholly mismatched scripts and zero-length chunks are rejected',()=>{
 assert.equal(whisperResponseSchema.parse({text:'',chunks:null}).chunks,null);
 for(const chunks of [null,[],[chunk('Hello',1,1)]])assert.throws(()=>align({text:'Hello',chunks},'Hello',2),/No timed speech/);
 assert.throws(()=>align({text:'Completely different words',chunks:[chunk('Completely different words',0,2)]},'Your actual narration script',2),/does not sufficiently match/);
});
test('missing final end uses duration and out-of-range intervals cannot escape the recording',()=>{
 const r=align({text:'Hello world',chunks:[chunk('Hello',-.1,.5),chunk('world',.5,null)]},'Hello world',2);
 assert.deepEqual(r.map(w=>[w.start,w.end]),[[0,.5],[.5,2]]);
});

test('an approved script consisting of a numeral retains its measured speech interval',()=>{
 const r=align({text:'20',chunks:[chunk('20',0,1)]},'20',1);assert.deepEqual(r.map(w=>[w.text,w.start,w.end]),[['20',0,1]]);
});
