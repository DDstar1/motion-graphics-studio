import test from 'node:test';
import assert from 'node:assert/strict';
import {newProject,newClip,duplicateProjectAsDraft,canChangeProjectSettings} from '../src/lib/studio-model.ts';
test('a new version retains its compiled plan and references while unlocking output settings',()=>{
 const source={...newProject('Story','Brief'),referenceIds:['ref'],firstRenderStartedAt:'2026-10-13T10:00:00Z'};
 source.clips=[{...newClip(0),referenceIds:['ref'],technicalPrompt:'Saved H3 prompt',videoUrl:'https://example.invalid/video.mp4',videoStoragePath:'r2:videos/original.mp4',status:'validated'}];
 const copy=duplicateProjectAsDraft(source);
 assert.notEqual(copy.id,source.id);assert.notEqual(copy.clips[0].id,source.clips[0].id);
 assert.deepEqual(copy.referenceIds,['ref']);assert.deepEqual(copy.clips[0].referenceIds,['ref']);
 assert.equal(copy.clips[0].technicalPrompt,'Saved H3 prompt');assert.equal(copy.clips[0].status,'draft');
 assert.equal(copy.clips[0].videoUrl,undefined);assert.equal(copy.clips[0].videoStoragePath,undefined);
 assert.equal(copy.firstRenderStartedAt,undefined);assert.equal(canChangeProjectSettings(copy),true);
 assert.equal(canChangeProjectSettings(source),false);assert.ok(source.clips[0].videoUrl);
 assert.equal(canChangeProjectSettings({...copy,firstRenderStartedAt:'2026-10-13T11:00:00Z'}),false);
});
test('a version restores project links for references retained by its copied clips',()=>{
 const source={...newProject('Story','Brief'),referenceIds:[]};
 source.clips=[{...newClip(0),referenceIds:['mia','room'],technicalPrompt:'Saved prompt'},
 {...newClip(1),referenceIds:['kai','room'],technicalPrompt:'Saved continuation'}];
 const copy=duplicateProjectAsDraft(source);
 assert.deepEqual(copy.referenceIds,['mia','room','kai']);assert.deepEqual(source.referenceIds,[]);
 assert.deepEqual(copy.clips[0].referenceIds,['mia','room']);
});
