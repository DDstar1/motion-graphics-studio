import test from 'node:test';
import assert from 'node:assert/strict';
import {managedRenderWorkerImage,SUBTITLE_WORKER_IMAGE} from '../src/lib/managed-render-image.ts';
test('managed H3 allocations select the verified caption image while custom and Qwen templates remain intact',()=>{
 for(const tag of ['vast-slim-legacy@sha256:old','vast-legacy@sha256:old'])assert.equal(managedRenderWorkerImage('ghcr.io/ddstar1/comfyui_minimax_h3_extender:'+tag),SUBTITLE_WORKER_IMAGE);
 for(const custom of ['image@sha256:pinned','other-owner/worker:vast-latest','ghcr.io/ddstar1/comfyui_minimax_h3_extender:qwen-voice-latest'])assert.equal(managedRenderWorkerImage(custom),custom);
 assert.equal(SUBTITLE_WORKER_IMAGE,'ghcr.io/ddstar1/comfyui_minimax_h3_extender:vast-slim-latest');
});
