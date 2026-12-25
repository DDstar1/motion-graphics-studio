import { test } from 'node:test';
import assert from 'node:assert/strict';
import { directorGenerationContext } from '../src/lib/director-context.ts';

test('completed dialogue is omitted from previous context without changing target or source', () => {
  const previous = { id: 'previous', description: 'Mia says, “Welcome to my first podcast.” She stays seated.',
    technicalPrompt: '<d>[English] Welcome to my first podcast.</d>',
    endState: 'Mia faces forward after saying "Welcome to my first podcast."',
    requestedChange: 'Old change', pendingDescription: 'Old brief' };
  const target = { id: 'target', description: 'Kai says, “You’re welcome.”', requestedChange: 'Repeat the welcome deliberately.' };
  const input = { action: 'revise', clipId: 'target', project: { story: 'Welcome to my first podcast.', clips: [previous, target] } };
  const result = directorGenerationContext(input);
  assert.equal(result.project.clips[0].technicalPrompt, undefined);
  assert.doesNotMatch(result.project.clips[0].description, /Welcome/);
  assert.doesNotMatch(result.project.clips[0].endState, /Welcome/);
  assert.match(result.project.clips[0].description, /She stays seated/);
  assert.equal(result.project.clips[1], target);
  assert.match(previous.technicalPrompt, /Welcome/);
  assert.equal(result.project.story, input.project.story);
});

test('planning preserves the source story for dialogue assignment', () => {
  const input = { action: 'plan', project: { story: 'Mia welcomes her audience.', clips: [] } };
  assert.equal(directorGenerationContext(input), input);
});

test('quoted visual anchors survive while an untagged spoken line is omitted', () => {
  const input = { action: 'revise', clipId: 'target', project: { clips: [
    { id: 'previous', description: 'The “ON AIR” sign glows. Mia says clearly, “Hello.”', endState: 'The sign reads “ON AIR”.' },
    { id: 'target', description: 'Kai nods.' },
  ] } };
  const previous = directorGenerationContext(input).project.clips[0];
  assert.match(previous.description, /“ON AIR”/);
  assert.match(previous.endState, /“ON AIR”/);
  assert.doesNotMatch(previous.description, /Hello/);
});
