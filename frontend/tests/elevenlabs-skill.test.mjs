import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {publishedElevenSkill,elevenSkillPin,elevenSkillTool} from '../src/lib/server/elevenlabs-skill.ts';

test('the application pins the verified publication and the skill files match its downloaded hashes',async()=>{
 const root=new URL('../../skills/elevenlabs-audio/',import.meta.url);
 const receipt=JSON.parse(await readFile(new URL('openai-publication.json',root),'utf8'));
 assert.equal(receipt.verifiedDownload,true);assert.equal(publishedElevenSkill.id,receipt.skillId);assert.equal(publishedElevenSkill.version,String(receipt.apiVersion));assert.equal(publishedElevenSkill.contentHash,receipt.contentHash);
 for(const [name,hash]of Object.entries(receipt.files))assert.equal(createHash('sha256').update(await readFile(new URL(name,root))).digest('hex'),hash,name);
 const source=JSON.parse(await readFile(new URL('sources.json',root),'utf8'));assert.equal(source.sources.length,14);assert.equal(source.sources[0].access.includes('supplied'),true);
});
test('skill invocation uses a pinned uploaded reference and has no network or credentials',()=>{
 const tool=elevenSkillTool(),pin=elevenSkillPin();assert.equal(tool.type,'shell');assert.deepEqual(tool.environment.network_policy,{type:'disabled'});assert.deepEqual(tool.environment.skills,[{type:'skill_reference',skill_id:pin.id,version:pin.version}]);assert.match(pin.version,/^[1-9][0-9]*$/);assert.equal(JSON.stringify(tool).includes('api-key'),false);
});
test('unsupported latest/unpinned runtime overrides are rejected',()=>{
 const old=process.env.OPENAI_ELEVENLABS_SKILL_VERSION;process.env.OPENAI_ELEVENLABS_SKILL_VERSION='latest';try{assert.throws(elevenSkillPin,/pinned positive integer/);}finally{if(old===undefined)delete process.env.OPENAI_ELEVENLABS_SKILL_VERSION;else process.env.OPENAI_ELEVENLABS_SKILL_VERSION=old;}
});
