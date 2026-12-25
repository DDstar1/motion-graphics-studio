import test from 'node:test';
import assert from 'node:assert/strict';
import { keepServerValidation } from '../src/lib/project-store.ts';

const video = 'r2:videos/owner/project/clip/render.mp4';

test('a stale page cannot un-validate a finished clip that keeps the same video', () => {
  assert.equal(keepServerValidation({ status: 'validated', video_url: video }, { status: 'draft', video_url: video }), true);
  assert.equal(keepServerValidation({ status: 'validated', video_url: video }, { status: 'ready', video_url: video }), true);
});

test('edits that clear or replace the video still reset the status', () => {
  assert.equal(keepServerValidation({ status: 'validated', video_url: video }, { status: 'draft', video_url: null }), false);
  assert.equal(keepServerValidation({ status: 'validated', video_url: video }, { status: 'draft', video_url: video + '.new' }), false);
});

test('clips the server never validated are saved as sent', () => {
  assert.equal(keepServerValidation({ status: 'draft', video_url: video }, { status: 'draft', video_url: video }), false);
  assert.equal(keepServerValidation({ status: 'validated', video_url: null }, { status: 'draft', video_url: null }), false);
  assert.equal(keepServerValidation(undefined, { status: 'draft', video_url: video }), false);
  assert.equal(keepServerValidation({ status: 'validated', video_url: video }, { status: 'validated', video_url: video }), false);
});

test('a tab writes a clip video only when it changed that video', async () => {
  const { pageChangedVideo } = await import('../src/lib/project-store.ts');
  // Opened while the clip rendered: no video then, none now. The finished video must stay.
  assert.equal(pageChangedVideo({ videoStoragePath: undefined }, { videoStoragePath: undefined }, true), false);
  assert.equal(pageChangedVideo({ videoStoragePath: video }, { videoStoragePath: video }, true), false);
  // The tab cleared or replaced the video itself.
  assert.equal(pageChangedVideo({ videoStoragePath: video }, { videoStoragePath: undefined }, true), true);
  assert.equal(pageChangedVideo({ videoStoragePath: undefined }, { videoStoragePath: video }, true), true);
  // New clips, or saves without a baseline, send everything.
  assert.equal(pageChangedVideo(undefined, { videoStoragePath: video }, true), true);
  assert.equal(pageChangedVideo({ videoStoragePath: video }, { videoStoragePath: video }, false), true);
});
