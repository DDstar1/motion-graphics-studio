import test from 'node:test';
import assert from 'node:assert/strict';
import {narratorVoiceWrite} from '../src/lib/project-store.ts';

const sarah={source:'generated',name:'Sarah',engine:'elevenlabs',elevenVoiceId:'EXAVITQu4vr4xnSDxMaL'};
const gideon={source:'platform',id:'7c0f2d37-ce7a-4bb9-88d0-19c89ca4d825',name:'Gideon'};

test('a page holding an older copy cannot clear a newer narrator voice',()=>{
  // The page loaded with no voice and did not change it; the server now has Sarah.
  assert.equal(narratorVoiceWrite(null,null,sarah,true),'skip');
});

test('a voice the page changed is written when nobody else changed it',()=>{
  assert.equal(narratorVoiceWrite(null,sarah,null,true),'write');
  assert.equal(narratorVoiceWrite(sarah,gideon,sarah,true),'write');
  assert.equal(narratorVoiceWrite(sarah,null,sarah,true),'write');
  assert.equal(narratorVoiceWrite(null,sarah,sarah,true),'write');
});

test('changing a voice that was also changed elsewhere is refused',()=>{
  assert.equal(narratorVoiceWrite(null,gideon,sarah,true),'conflict');
});

test('new projects and first saves write the voice; an absent field is never written',()=>{
  assert.equal(narratorVoiceWrite(undefined,sarah,undefined,false),'write');
  assert.equal(narratorVoiceWrite(undefined,sarah,null,false),'write');
  assert.equal(narratorVoiceWrite(sarah,undefined,null,true),'skip');
});
