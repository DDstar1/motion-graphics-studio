import test from 'node:test';
import assert from 'node:assert/strict';
import {newerVersionLive,reloadIsSafe,IDLE_BEFORE_RELOAD_MS} from '../src/lib/version-reload.ts';

test('a newer deploy is detected only when both revisions are known and differ',()=>{
  assert.equal(newerVersionLive('aaa','bbb'),true);
  assert.equal(newerVersionLive('aaa','aaa'),false);
  assert.equal(newerVersionLive(null,'bbb'),false);
  assert.equal(newerVersionLive('aaa',null),false);
  assert.equal(newerVersionLive('unknown','bbb'),false);
});

test('a reload waits for typing and pending uploads or saves, then needs a hidden tab or an idle user',()=>{
  const base={hidden:false,idleMs:0,typing:false,pendingWrites:0};
  assert.equal(reloadIsSafe(base),false);
  assert.equal(reloadIsSafe({...base,hidden:true}),true);
  assert.equal(reloadIsSafe({...base,idleMs:IDLE_BEFORE_RELOAD_MS}),true);
  assert.equal(reloadIsSafe({...base,hidden:true,typing:true}),false);
  assert.equal(reloadIsSafe({...base,hidden:true,pendingWrites:1}),false);
});
