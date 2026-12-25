import test from 'node:test';
import assert from 'node:assert/strict';
import {errorMessage} from '../src/lib/error-message.ts';
test('render preparation preserves database errors instead of claiming the GPU render failed',()=>{
 const message='This reference is used by a clip. Reload the project before saving or remove it from the clips first.';
 assert.equal(errorMessage({code:'P0001',message},'The render failed.'),message);
 assert.equal(errorMessage(new Error('GPU unavailable'),'Unknown'),'GPU unavailable');
 assert.equal(errorMessage(null,'The render could not be started.'),'The render could not be started.');
});
