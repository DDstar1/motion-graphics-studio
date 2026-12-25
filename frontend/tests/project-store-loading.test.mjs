import test from 'node:test';
import assert from 'node:assert/strict';
import { videoEditForSource, loadAccountProject, loadClipPromptHistory, loadProjectSummaries } from '../src/lib/project-store.ts';

function mockClient(rows, calls, gate = Promise.resolve()) {
  return { storage: { from() { return { getPublicUrl(path) { return { data: { publicUrl: path } }; } }; } }, from(table) {
    const call = { table, filters: [] }; calls.push(call);
    const chain = {
      select() { return chain; },
      eq(key, value) { call.filters.push([key, value]); return chain; },
      not(key, operator, value) { call.filters.push([key, operator, value]); return chain; },
      in(key, values) { call.filters.push([key, values]); return chain; },
      order() { return chain; },
      then(resolve, reject) { return gate.then(() => ({ data: rows[table] ?? [], error: null })).then(resolve, reject); },
    };
    return chain;
  } };
}

test('project cards report active rendering and full-story work independently of finished clips', async () => {
  const calls = [];
  const projects = ['rendering', 'between-clips', 'finished', 'draft'];
  const client = mockClient({
    comfyTR_projects: projects.map(id => ({ id, title: id, updated_at: '2026-10-29' })),
    comfyTR_clips: [{ project_id: 'rendering', video_url: 'https://example.com/old.mp4' },
      { project_id: 'finished', video_url: 'https://example.com/done.mp4' },
      { project_id: 'draft', video_url: '' }],
    comfyTR_render_jobs: [{ project_id: 'rendering' }, { project_id: 'rendering' }],
    comfyTR_story_runs: [{ project_id: 'between-clips' }],
  }, calls);
  const summaries = await loadProjectSummaries(client, 'owner');
  assert.deepEqual(summaries.map(p => [p.id, p.generating, p.allClipsGenerated]), [
    ['rendering', true, true], ['between-clips', true, false],
    ['finished', false, true], ['draft', false, false],
  ]);
  assert.ok(calls.every(call => call.filters.some(([key, value]) => key === 'owner_id' && value === 'owner')));
  assert.deepEqual(calls.find(c => c.table === 'comfyTR_render_jobs').filters.at(-1),
    ['status', ['submitting', 'queued', 'running']]);
  assert.deepEqual(calls.find(c => c.table === 'comfyTR_story_runs').filters.at(-1), ['status', 'running']);
});

test('opening a project starts assets with other queries and does not load archives', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const calls = [];
  const client = mockClient({
    comfyTR_projects: [{ id: 'project', title: 'Test', updated_at: '2026-10-10' }],
    comfyTR_clips: [{ id: 'clip', project_id: 'project', title: 'Scene', technical_prompt: 'Current prompt' }],
  }, calls, gate);
  const loading = loadAccountProject(client, 'owner', 'project');
  assert.equal(calls.length, 5);
  assert.ok(calls.some(call => call.table === 'comfyTR_clip_video_assets'));
  assert.ok(calls.every(call => call.filters.some(([key, value]) => key === 'owner_id' && value === 'owner')));
  release();
  const [project] = await loading;
  assert.equal(project.clips[0].technicalPrompt, 'Current prompt');
  assert.equal(project.clips[0].promptHistory, undefined);
  assert.ok(!calls.some(call => call.table === 'comfyTR_clip_prompt_versions'));
});

test('on-demand archive loading is scoped to the owner and requested clip', async () => {
  const calls = [];
  const client = mockClient({ comfyTR_clip_prompt_versions: [{ description: 'Old brief', technical_prompt: 'Old prompt', reference_ids: ['ref'], duration: 10, created_at: '2026-10-09' }] }, calls);
  const history = await loadClipPromptHistory(client, 'owner', 'clip');
  assert.deepEqual(calls[0].filters, [['owner_id', 'owner'], ['clip_id', 'clip']]);
  assert.equal(history.length, 1);
  assert.equal(history[0].technicalPrompt, 'Old prompt');
  assert.deepEqual(history[0].referenceIds, ['ref']);
});

test('reopening a project restores saved background sound placement settings', async () => {
  const previous = process.env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL;
  process.env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL = 'https://media.example.com';
  try {
    const backgroundSounds = [{ id: 'placement', soundId: 'sound', start: 2, sourceOffset: 1, duration: 3, volume: 0.2, fadeIn: 0.3, fadeOut: 0.5 }];
    const client = mockClient({
      comfyTR_projects: [{ id: 'project', title: 'Test', updated_at: '2026-10-24' }],
      comfyTR_clips: [{ id: 'clip', project_id: 'project', title: 'Scene', video_url: 'r2:videos/original.mp4' }],
      comfyTR_clip_video_edits: [{ clip_id: 'clip', revision: 'revision', source_path: 'r2:videos/original.mp4',
        original_duration: 10, duration: 10, removed: [], background_sounds: backgroundSounds, storage_path: 'r2:videos/mixed.mp4' }],
    }, []);
    const [project] = await loadAccountProject(client, 'owner', 'project');
    assert.deepEqual(project.clips[0].videoEdit.backgroundSounds, backgroundSounds);
    assert.equal(project.clips[0].videoEdit.videoUrl, 'https://media.example.com/videos/mixed.mp4');
    assert.equal(project.clips[0].videoUrl, 'https://media.example.com/videos/original.mp4');
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL;
    else process.env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL = previous;
  }
});

test('completed clip hydration uses narrated output only for its exact original source',()=>{
 const previous=process.env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL;process.env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL='https://media.example.com';
 try{
  const client=mockClient({},[]);
  const row={source_path:'r2:videos/current.mp4',storage_path:'r2:videos/narrated.mp4',revision:'edited',original_duration:10,duration:8,removed:[],background_sounds:[{soundId:'callum',sourceOffset:7.36,duration:8}]};
  const edit=videoEditForSource(client,row,'r2:videos/current.mp4');
  assert.equal(edit.videoUrl,'https://media.example.com/videos/narrated.mp4');assert.equal(edit.backgroundSounds[0].soundId,'callum');
  assert.equal(videoEditForSource(client,row,'r2:videos/regenerated.mp4'),undefined);
  assert.equal(videoEditForSource(client,null,'r2:videos/current.mp4'),undefined);
 }finally{if(previous===undefined)delete process.env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL;else process.env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL=previous;}
});
