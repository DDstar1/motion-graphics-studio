import test from 'node:test';
import assert from 'node:assert/strict';
import {newProject,duplicateProjectAsDraft} from '../src/lib/studio-model.ts';
import {renderLoras,NATURAL_MOTION_LORA} from '../src/lib/render-sampling.ts';
test('new projects default to permanent 0.5 motion repair and 16-step no-Turbo',()=>{
 const project=newProject('Test','Story');assert.equal(project.motionAdapter,'natural');assert.equal(project.samplingPreset,'ref2va-16step');
 assert.equal(renderLoras(project.samplingPreset,project.motionAdapter).find(l=>l.name===NATURAL_MOTION_LORA).strength,0.5);
});
test('new versions preserve the explicitly selected motion option',()=>{
 const p=newProject('Test','Story');p.motionAdapter='none';assert.equal(duplicateProjectAsDraft(p).motionAdapter,'none');
});
