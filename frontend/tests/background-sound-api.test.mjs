import { ACTIVE_DIALOGUE_STATUSES } from "../src/lib/dialogue-status.ts";
import { subtitlesSchema } from '../src/lib/subtitles.ts';
import { generatedAudioDetails } from '../src/lib/elevenlabs.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { normalizeCuts } from '../src/lib/video-edits.ts';
import { MAX_BACKGROUND_SOUND_BYTES, dialogueMuteRanges, normalizeSoundPlacements } from '../src/lib/background-sounds.ts';

const require = createRequire(import.meta.url);
// The route helper signs playback capabilities; no production credential is used.
process.env.SUPABASE_SERVICE_ROLE_KEY = 'background-sound-api-test-signing-secret';
const origin = 'https://www.clipweave.xyz';
const owner = '10000000-0000-4000-8000-000000000001';
const other = '20000000-0000-4000-8000-000000000002';
const clipId = '30000000-0000-4000-8000-000000000003';
const projectId = '40000000-0000-4000-8000-000000000004';
const soundId = '50000000-0000-4000-8000-000000000005';
const revision = '60000000-0000-4000-8000-000000000006';
const sourcePath = `r2:videos/${owner}/${projectId}/original.mp4`;
const placement = { id: '70000000-0000-4000-8000-000000000007', soundId,
  start: 2, sourceOffset: 1, duration: 4, volume: 0.3, fadeIn: 1, fadeOut: 1 };
let moduleId = 0;

// Exercise the actual route handlers. Only external auth, database, storage and
// encoding boundaries are substituted; parsing and timeline validation are real.
async function loadHandler(relativePath, dependencies) {
  dependencies = { "@/lib/subtitles": {subtitlesSchema}, "@/lib/elevenlabs": { generatedAudioDetails }, "../elevenlabs": { generatedAudioDetails }, "../elevenlabs.ts": { generatedAudioDetails }, ...dependencies };
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  const key = `clipweave-route-test-${moduleId++}`;
  globalThis[key] = dependencies;
  let code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  code = code.replace(/import ["']server-only["'];\s*/g, '');
  code = code.replace(/import\s+(\{[^;]+?\})\s+from\s+["']([^"']+)["'];/g, (statement, bindings, specifier) => {
    if (Object.hasOwn(dependencies, specifier))
      return `const ${bindings.replace(/\bas\b/g, ':')} = globalThis[${JSON.stringify(key)}][${JSON.stringify(specifier)}];`;
    if (specifier === 'zod')
      return `import ${bindings} from ${JSON.stringify(pathToFileURL(require.resolve('zod')).href)};`;
    if (['@/lib/request-origin','../request-origin.ts'].includes(specifier)) return `import ${bindings} from ${JSON.stringify(new URL('../src/lib/request-origin.ts',import.meta.url).href)};`;
    if (specifier === './sound-paths.ts') return `import ${bindings} from ${JSON.stringify(new URL('../src/lib/server/sound-paths.ts',import.meta.url).href)};`;
    if (specifier.startsWith('node:')) return statement;
    throw new Error(`Unmocked route dependency: ${specifier}`);
  });
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}#${key}`);
}

function database(tables, rpcResult = true) {
  const queries = [], calls = [];
  const client = {
    from(table) {
      const filters = [];
      let mutation;
      const query = {
        select() { return query; },
        eq(column, value) { filters.push(row => row[column] === value); return query; },
        in(column, values) { filters.push(row => values.includes(row[column])); return query; },
        lt(column, value) { filters.push(row => row[column] < value); return query; },
        update(values) { mutation = { type: 'update', values }; return query; },
        delete() { mutation = { type: 'delete' }; return query; },
        order() { return query; },
        limit() { return query; },
        async single() { const result = await run(); return { data: result.data[0] ?? null, error: result.error }; },
        async maybeSingle() { return query.single(); },
        then(resolve, reject) { return run().then(resolve, reject); },
      };
      async function run() {
        queries.push(table);
        const rows = (tables[table] ?? []).filter(row => filters.every(filter => filter(row)));
        if (mutation?.type === 'update') rows.forEach(row => Object.assign(row, mutation.values));
        if (mutation?.type === 'delete') tables[table] = (tables[table] ?? []).filter(row => !rows.includes(row));
        return { data: rows.map(row => ({ ...row })), error: null };
      }
      return query;
    },
    async rpc(name, args) {
      calls.push({ name, args });
      return typeof rpcResult === 'function' ? rpcResult(name, args) : { data: rpcResult, error: null };
    },
  };
  return { client, queries, calls };
}

async function videoFixture(options = {}) {
  const db = database({
    comfyTR_clips: [{ id: clipId, owner_id: options.clipOwner ?? owner, project_id: projectId, video_url: sourcePath }],
    comfyTR_clip_video_edits: options.previous ? [{ clip_id: clipId, ...options.previous }] : [],
    comfyTR_render_jobs: options.active ? [{ id: revision, clip_id: clipId, status: 'running' }] : [],
    comfyTR_background_sounds: [{ id: soundId, owner_id: options.soundOwner ?? owner,
      status: options.soundStatus ?? 'ready', storage_path: options.soundPath ?? `r2:audio/${owner}/${soundId}.m4a`, duration: 8,
      byte_size: options.soundBytes ?? 4096 }],
  }, options.commit ?? true);
  const storage = { downloaded: [], audio: [], uploads: [], deleted: [], encoded: [], queued: [] };
  const api = await loadHandler('../src/app/api/videos/edit/route.ts', {
    '@/lib/server/render-auth': { authenticatedClient: async () => {
      if (options.auth === false) throw new Error('AUTH_REQUIRED');
      return { client: db.client, user: { id: owner } };
    } },
    '@/lib/server/admin': { adminClient: () => db.client },
    '@/lib/server/video-processor': {processorEnabled:()=>Boolean(options.offload),queueClipEdit:async input=>{storage.queued.push(input);return{id:revision,status:'queued'};}},
    '@/lib/server/edit-video': { editVideoFile: async (source, cuts, audio, muteOriginal) => {
      const duration = 10 - cuts.reduce((sum, cut) => sum + cut.end - cut.start, 0);
      normalizeCuts(cuts, 10);
      normalizeSoundPlacements(audio.map(item => item.placement), duration,
        new Map(audio.map(item => [item.placement.soundId, item.duration])));
      storage.encoded.push({ source, cuts, audio, muteOriginal });
      return { bytes: new Uint8Array([1, 2, 3]), originalDuration: 10, duration };
    } },
    '@/lib/video-edits': { normalizeCuts },
    '@/lib/background-sounds': { dialogueMuteRanges, normalizeSoundPlacements },
    '@/lib/server/video-storage': {
      downloadVideo: async (_client, path) => { storage.downloaded.push(path); return new Uint8Array([10]); },
      downloadMediaBounded: async (path, bound) => {
        storage.audio.push({ path, bound });
        if (options.storageError) throw new Error('S3 denied https://private.invalid/object?secret=credential');
        return new Uint8Array([20]);
      },
      uploadVideo: async (path, bytes) => { storage.uploads.push({ path, bytes }); },
      deleteVideos: async (_client, paths) => { storage.deleted.push(...paths); },
      publicVideoUrl: async (_client, path) => `https://media.invalid/${encodeURIComponent(path)}`,
      r2VideoPath: key => `r2:videos/${key}`,
    },
  });
  const send = (input = {}, headers = {}) => api.POST(new Request(`${origin}/api/videos/edit`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ clipId, sourcePath, expectedRevision: options.previous?.revision ?? null,
      removed: [], backgroundSounds: [placement], ...input }),
  }));
  return { api, send, storage, db };
}

test('video sound edits reject foreign origins and unsigned requests before any database/media access', async () => {
  const foreign = await videoFixture();
  assert.equal((await foreign.send({}, { Origin: 'https://attacker.invalid' })).status, 403);
  assert.deepEqual(foreign.db.queries, []);
  const unsigned = await videoFixture({ auth: false });
  assert.equal((await unsigned.send()).status, 401);
  assert.deepEqual(unsigned.db.queries, []);
  assert.deepEqual(unsigned.storage.downloaded, []);
});

test('video sound edits enforce clip ownership and current original path', async () => {
  const foreign = await videoFixture({ clipOwner: other });
  assert.equal((await foreign.send()).status, 404);
  assert.deepEqual(foreign.storage.downloaded, []);
  const changed = await videoFixture();
  assert.equal((await changed.send({ sourcePath: 'r2:videos/another-source.mp4' })).status, 409);
  assert.deepEqual(changed.storage.downloaded, []);
});

test('video sound edits cannot use another owner sound or an unfinished upload', async () => {
  for (const options of [{ soundOwner: other }, { soundStatus: 'pending' }, { soundStatus: 'processing' }]) {
    const fixture = await videoFixture(options);
    assert.equal((await fixture.send()).status, 409);
    assert.deepEqual(fixture.storage.audio, []);
    assert.deepEqual(fixture.storage.downloaded, []);
    assert.deepEqual(fixture.db.calls, []);
  }
});

test('sound-only edits encode the untouched original and persist independently controlled placements', async () => {
  const { send, storage, db } = await videoFixture();
  const response = await send();
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.edit.removed, []);
  assert.deepEqual(result.edit.backgroundSounds, [placement]);
  assert.deepEqual(storage.downloaded, [sourcePath]);
  assert.equal(storage.audio.length, 1);
  assert.equal(storage.audio[0].bound, 25 * 1024 * 1024);
  assert.equal(storage.encoded[0].audio[0].placement.volume, 0.3);
  assert.equal(db.calls[0].name, 'comfyTR_commit_video_edit');
  assert.deepEqual(db.calls[0].args.p_edit.background_sounds, [placement]);
  assert.deepEqual(storage.deleted, []);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
});

test('explicit reset removes sounds and cuts without downloading or re-encoding', async () => {
  const { send, storage, db } = await videoFixture({ previous: { revision, background_sounds: [placement] } });
  const response = await send({ backgroundSounds: [] });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { edit: null });
  assert.equal(db.calls[0].args.p_edit, null);
  assert.deepEqual(storage.downloaded, []);
  assert.deepEqual(storage.encoded, []);
});

test('older cutting clients preserve the saved soundtrack when backgroundSounds is omitted', async () => {
  const { send, db } = await videoFixture({ previous: { revision, background_sounds: [placement] } });
  const response = await send({ backgroundSounds: undefined, removed: [{ start: 9, end: 10 }] });
  assert.equal(response.status, 200);
  assert.deepEqual(db.calls[0].args.p_edit.background_sounds, [placement]);
});

test('stale edits and active renders stop processing before media download', async () => {
  const stale = await videoFixture({ previous: { revision, background_sounds: [] } });
  assert.equal((await stale.send({ expectedRevision: null })).status, 409);
  assert.deepEqual(stale.storage.downloaded, []);
  const active = await videoFixture({ active: true });
  assert.equal((await active.send()).status, 409);
  assert.deepEqual(active.storage.downloaded, []);
});

test('a source/revision/delete race rejected at commit removes the uncommitted export', async () => {
  const { send, storage } = await videoFixture({ commit: false });
  assert.equal((await send()).status, 409);
  assert.equal(storage.uploads.length, 1);
  assert.deepEqual(storage.deleted, [storage.uploads[0].path]);
});

test('invalid sound settings and timeline bounds never upload or commit an export', async () => {
  for (const change of [{ volume: 1.1 }, { start: 9 }, { sourceOffset: 6 }, { fadeIn: 3, fadeOut: 3 }]) {
    const { send, storage, db } = await videoFixture();
    assert.equal((await send({ backgroundSounds: [{ ...placement, ...change }] })).status, 400);
    assert.deepEqual(storage.uploads, []);
    assert.deepEqual(db.calls, []);
  }
});

test('aggregate sound size and oversized request bodies are bounded before media download', async () => {
  const huge = await videoFixture({ soundBytes: 65 * 1024 * 1024 });
  assert.equal((await huge.send()).status, 400);
  assert.deepEqual(huge.storage.audio, []);
  const oversized = await videoFixture();
  const response = await oversized.api.POST(new Request(`${origin}/api/videos/edit`, {
    method: 'POST', headers: { Origin: origin }, body: 'x'.repeat(256001),
  }));
  assert.equal(response.status, 413);
  assert.deepEqual(oversized.db.queries, []);
});

test('storage diagnostics and malformed JSON are not exposed in video-edit responses', async () => {
  const failure = await videoFixture({ storageError: true });
  const response = await failure.send();
  assert.equal(response.status, 400);
  const result = await response.json();
  assert.equal(result.error, 'Video editing failed. Please try again.');
  assert.doesNotMatch(JSON.stringify(result), /credential|private\.invalid|S3/);
  const invalid = await videoFixture();
  const malformed = await invalid.api.POST(new Request(`${origin}/api/videos/edit`, {
    method: 'POST', headers: { Origin: origin }, body: '{broken',
  }));
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error, 'Choose valid video edit settings.');
  assert.deepEqual(invalid.db.queries, []);
});

async function libraryFixture(options = {}) {
  const row = { id: soundId, owner_id: options.soundOwner ?? owner, name: 'Rain', status: options.status ?? 'ready',
    upload_path: `r2:audio/background-uploads/${owner}/${soundId}/source`,
    storage_path: `r2:audio/background-sounds/${owner}/${soundId}/validated.m4a`,
    duration: 8, byte_size: options.byteSize ?? 4, content_type: 'audio/mp4',
    created_at: new Date(Date.now() - (options.ageMs ?? 1000)).toISOString(),
    processing_started_at: null };
  const db = database({ comfyTR_background_sounds: [row], ...options.tables }, (name, args) => {
    if (options.rpcError) return { data: null, error: { message: options.rpcError } };
    if (name === 'comfyTR_reserve_background_sound') return { data: options.reserve ?? true, error: null };
    if (name === 'comfyTR_delete_background_sound') return { data: args.p_owner === row.owner_id
      ? [{ storage_path: row.storage_path, upload_path: row.upload_path }] : [], error: null };
    throw new Error(`Unexpected RPC ${name}`);
  });
  const storage = { downloaded: [], uploaded: [], deleted: [], normalized: [] };
  const shared = await loadHandler('../src/lib/server/background-sounds.ts', {
    './video-storage': { deleteMedia: async paths => { storage.deleted.push(...paths); }, narrationPreviewPaths: async()=>[],
      signedMediaUrl: async path => `https://private.invalid/${encodeURIComponent(path)}` },
  });
  const dependencies = {
    '@/lib/server/render-auth': { authenticatedClient: async () => {
      if (options.auth === false) throw new Error('AUTH_REQUIRED');
      return { client: db.client, user: { id: owner } };
    } },
    '@/lib/server/admin': { adminClient: () => db.client },
    '@/lib/server/background-sounds': shared,
    '@/lib/background-sounds': { MAX_BACKGROUND_SOUND_BYTES },
    '@/lib/server/normalize-background-audio': { MAX_BACKGROUND_SOUND_BYTES: 25 * 1024 * 1024,
      normalizeBackgroundAudio: async bytes => {
        storage.normalized.push(bytes);
        if (options.invalidAudio) throw new Error('This audio file could not be read.');
        return { bytes: new Uint8Array([9, 9, 9]), duration: 8 };
      } },
    '@/lib/server/video-storage': {
      downloadMediaBounded: async (path, bound) => {
        storage.downloaded.push({ path, bound });
        return options.multipart ? new Uint8Array(bound) : new Uint8Array(options.incomplete ? [1] : [1, 2, 3, 4]);
      },
      uploadMedia: async (path, bytes, mime) => { storage.uploaded.push({ path, bytes, mime }); },
      deleteMedia: async paths => { storage.deleted.push(...paths); }, narrationPreviewPaths: async()=>[],
    },
  };
  const catalog = await loadHandler('../src/app/api/background-sounds/route.ts', dependencies);
  const item = await loadHandler('../src/app/api/background-sounds/[soundId]/route.ts', dependencies);
  const complete = await loadHandler('../src/app/api/background-sounds/[soundId]/complete/route.ts', dependencies);
  const chunks = await loadHandler('../src/app/api/background-sounds/[soundId]/chunks/route.ts', dependencies);
  const context = { params: Promise.resolve({ soundId }) };
  const request = (method, body, headers = {}) => new Request(`${origin}/api/background-sounds/${soundId}`, {
    method, headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const chunkRequest = (index, bytes = new Uint8Array([1, 2, 3, 4]), headers = {}) => new Request(
    `${origin}/api/background-sounds/${soundId}/chunks?index=${encodeURIComponent(index)}`, {
      method: 'PUT', headers: { Origin: origin, 'Content-Type': 'application/octet-stream', ...headers }, body: bytes,
    });
  return { catalog, item, complete, chunks, context, request, chunkRequest, storage, db, row };
}

test('sound library listing and previews expose only this owner ready assets', async () => {
  const foreign = await libraryFixture({ soundOwner: other });
  const listed = await foreign.catalog.GET(foreign.request('GET'));
  assert.equal(listed.status, 200);
  assert.deepEqual(await listed.json(), { sounds: [] });
  assert.equal((await foreign.item.GET(foreign.request('GET'), foreign.context)).status, 404);
  const pending = await libraryFixture({ status: 'pending' });
  assert.deepEqual(await (await pending.catalog.GET(pending.request('GET'))).json(), { sounds: [] });
});

test('clip sounds expose the current dialogue status and saved edit while filtering old and foreign tracks', async () => {
  const current = { id: soundId, owner_id: owner, name: 'Devon', status: 'ready', duration: 2,
    storage_path: `r2:audio/dialogue-${clipId}-1000-3000.m4a` };
  const stale = { ...current, id: other, name: 'Stale Devon' };
  const foreign = { ...current, id: revision, owner_id: other, name: 'Foreign sound' };
  const job = { clip_id: clipId, source_path: sourcePath, status: 'converting_dialogue',
    turns: [{ status: 'ready', soundId }, { status: 'ready', soundId: revision }] };
  const mediaEdit = { clip_id: clipId, owner_id: owner, revision, source_path: sourcePath, background_sounds: [] };
  const f = await libraryFixture({ tables: {
    comfyTR_clips: [{ id: clipId, owner_id: owner, project_id: projectId, video_url: sourcePath }],
    comfyTR_background_sounds: [current, stale, foreign],
    comfyTR_dialogue_jobs: [job, { ...job, source_path: 'old-source', turns: [{ status: 'ready', soundId: other }] }],
    comfyTR_clip_video_edits: [mediaEdit],
  } });
  const get = project => f.catalog.GET(new Request(`${origin}/api/background-sounds?projectId=${project}&clipId=${clipId}`));
  const before = await (await get(projectId)).json();
  assert.equal(before.clipAudio.status, 'converting_dialogue');
  assert.deepEqual(before.clipAudio.edit.background_sounds, []);
  assert.deepEqual(before.sounds.map(sound => sound.name), ['Devon']);
  job.status = 'completed';
  mediaEdit.background_sounds = [placement];
  const after = await (await get(projectId)).json();
  assert.equal(after.clipAudio.status, 'completed');
  assert.deepEqual(after.clipAudio.edit.background_sounds, [placement]);
  assert.equal((await get(other)).status, 404);
  const global = await f.catalog.GET(new Request(`${origin}/api/background-sounds`));
  assert.deepEqual(await global.json(), { sounds: [] });
});

test('project dialogue progress exposes only active jobs for the current render', async () => {
  const filters = [];
  let jobs = [
    { clip_id: clipId, source_path: sourcePath, comfyTR_clips: { video_url: sourcePath } },
    { clip_id: other, source_path: 'superseded', comfyTR_clips: { video_url: 'new-source' } },
  ];
  const query = {
    select: () => query,
    eq(field, value) { filters.push([field, value]); return query; },
    in(field, value) { filters.push([field, value]); return query; },
    async returns() { return { data: jobs, error: null }; },
  };
  const api = await loadHandler('../src/app/api/projects/dialogue-status/route.ts', {
    '@/lib/server/render-auth': { authenticatedClient: async () => ({ user: { id: owner } }) },
    '@/lib/server/admin': { adminClient: () => ({ from: () => query }) },
    '@/lib/dialogue-status': { ACTIVE_DIALOGUE_STATUSES },
  });
  const request = new Request(`${origin}/api/projects/dialogue-status?projectId=${projectId}`);
  const result = await api.GET(request);
  assert.deepEqual(await result.json(), { clips: [{ clipId, sourcePath }] });
  assert.deepEqual(filters, [['comfyTR_clips.project_id', projectId], ['comfyTR_clips.owner_id', owner],
    ['status', ACTIVE_DIALOGUE_STATUSES]]);
  assert.ok(ACTIVE_DIALOGUE_STATUSES.includes('pending'));
  assert.ok(!ACTIVE_DIALOGUE_STATUSES.includes('completed'));
  jobs = [];
  assert.deepEqual(await (await api.GET(request)).json(), { clips: [] });
});

test('sound uploads validate size/type and account quotas before reserving chunk uploads', async () => {
  const valid = { name: 'Rain', filename: 'rain.wav', byteSize: 4096 };
  for (const change of [{ byteSize: 25 * 1024 * 1024 + 1 }, { byteSize: 0 }, { filename: 'playlist.m3u8' }]) {
    const f = await libraryFixture();
    assert.equal((await f.catalog.POST(f.request('POST', { ...valid, ...change }))).status, 400);
    assert.deepEqual(f.storage.uploaded, []);
    assert.deepEqual(f.db.calls, []);
  }
  const full = await libraryFixture({ reserve: false });
  assert.equal((await full.catalog.POST(full.request('POST', valid))).status, 409);
  const f = await libraryFixture();
  const response = await f.catalog.POST(f.request('POST', valid));
  assert.equal(response.status, 201);
  assert.equal(f.db.calls[0].args.p_owner, owner);
  assert.equal(f.db.calls[0].args.p_content_type, 'audio/wav');
  const result = await response.json();
  assert.equal(result.uploadMode, 'chunks');
  assert.equal(result.chunkSize, 3 * 1024 * 1024);
  assert.equal(result.uploadUrl, `/api/background-sounds/${result.soundId}/chunks`);
  assert.equal(result.headers['Content-Type'], 'application/octet-stream');
});

test('library mutations require the site origin and cannot rename or delete another owner sound', async () => {
  const f = await libraryFixture({ soundOwner: other });
  assert.equal((await f.item.PATCH(f.request('PATCH', { name: 'Changed' }), f.context)).status, 404);
  assert.equal(f.row.name, 'Rain');
  assert.equal((await f.item.DELETE(f.request('DELETE'), f.context)).status, 404);
  assert.deepEqual(f.storage.deleted, []);
  const foreign = await libraryFixture();
  for (const [handler, method, body] of [[foreign.item.PATCH, 'PATCH', { name: 'Changed' }],
    [foreign.item.DELETE, 'DELETE', undefined], [foreign.complete.POST, 'POST', undefined]]) {
    assert.equal((await handler(foreign.request(method, body, { Origin: 'https://attacker.invalid' }), foreign.context)).status, 403);
  }
  assert.deepEqual(foreign.db.queries, []);
});

test('library deletion preserves assets that are in use or currently processing', async () => {
  for (const rpcError of ['SOUND_IN_USE', 'SOUND_PROCESSING']) {
    const f = await libraryFixture({ rpcError });
    assert.equal((await f.item.DELETE(f.request('DELETE'), f.context)).status, 409);
    assert.deepEqual(f.storage.deleted, []);
  }
  const f = await libraryFixture();
  assert.equal((await f.item.DELETE(f.request('DELETE'), f.context)).status, 200);
  assert.deepEqual(f.storage.deleted, [f.row.storage_path, f.row.upload_path,
    ...Array.from({ length: 9 }, (_, index) => `${f.row.upload_path}.part-${index}`)]);
});

test('sound completion rejects foreign, expired and processing uploads without reading storage', async () => {
  for (const options of [{ soundOwner: other, expected: 404 }, { status: 'pending', ageMs: 3600001, expected: 409 },
    { status: 'processing', expected: 409 }]) {
    const f = await libraryFixture(options);
    assert.equal((await f.complete.POST(f.request('POST'), f.context)).status, options.expected);
    assert.deepEqual(f.storage.downloaded, []);
    assert.deepEqual(f.storage.uploaded, []);
  }
});

test('completed sounds remain immutable and repeated completion does not process them again', async () => {
  const f = await libraryFixture({ status: 'pending' });
  const completed = await f.complete.POST(f.request('POST'), f.context);
  assert.equal(completed.status, 200);
  assert.equal(f.storage.downloaded[0].path, `${f.row.upload_path}.part-0`);
  assert.equal(f.storage.downloaded[0].bound, 4);
  assert.equal(f.storage.uploaded.length, 1);
  assert.notEqual(f.storage.uploaded[0].path, f.row.upload_path);
  assert.ok(f.storage.uploaded[0].path.startsWith(`r2:audio/background-sounds/${owner}/${soundId}/`));
  assert.equal(f.row.storage_path, f.storage.uploaded[0].path);
  assert.equal(f.row.status, 'ready');
  const retry = await f.complete.POST(f.request('POST'), f.context);
  assert.equal(retry.status, 200);
  assert.equal(f.storage.normalized.length, 1);
  assert.equal(f.storage.uploaded.length, 1);
  const retrySound = (await retry.json()).sound, completedSound = (await completed.json()).sound;
  assert.deepEqual({ ...retrySound, audioUrl: undefined }, { ...completedSound, audioUrl: undefined });
  assert.ok(retrySound.audioUrl.startsWith(`/api/background-sounds/${soundId}/audio?`));
  assert.equal((await f.chunks.PUT(f.chunkRequest('0'), f.context)).status, 409);
  assert.equal(f.storage.uploaded.length, 1);
});

test('chunk upload authenticates owner and rejects processing, ready and expired reservations', async () => {
  for (const options of [{ auth: false, status: 'pending', expected: 401 },
    { soundOwner: other, status: 'pending', expected: 404 }, { status: 'ready', expected: 409 },
    { status: 'processing', expected: 409 }, { status: 'pending', ageMs: 3600001, expected: 409 }]) {
    const f = await libraryFixture(options);
    assert.equal((await f.chunks.PUT(f.chunkRequest('0'), f.context)).status, options.expected);
    assert.deepEqual(f.storage.uploaded, []);
  }
  const foreign = await libraryFixture({ status: 'pending' });
  assert.equal((await foreign.chunks.PUT(foreign.chunkRequest('0', undefined, { Origin: 'https://attacker.invalid' }), foreign.context)).status, 403);
  assert.deepEqual(foreign.db.queries, []);
});

test('chunk upload rejects malformed, out-of-range and incorrectly sized parts', async () => {
  for (const index of ['-1', '9', '00', '1e0', '', 'x', '1']) {
    const f = await libraryFixture({ status: 'pending' });
    assert.equal((await f.chunks.PUT(f.chunkRequest(index), f.context)).status, 400);
    assert.deepEqual(f.storage.uploaded, []);
  }
  for (const bytes of [new Uint8Array(0), new Uint8Array(3), new Uint8Array(5)]) {
    const f = await libraryFixture({ status: 'pending' });
    assert.equal((await f.chunks.PUT(f.chunkRequest('0', bytes), f.context)).status, 400);
    assert.deepEqual(f.storage.uploaded, []);
  }
});

test('chunks save exact bounded parts under the trusted owner path and completion reassembles them', async () => {
  const size = 3 * 1024 * 1024;
  const f = await libraryFixture({ status: 'pending', byteSize: size + 4, multipart: true });
  const first = await f.chunks.PUT(f.chunkRequest('0', new Uint8Array(size)), f.context);
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { index: 0, received: size });
  const second = await f.chunks.PUT(f.chunkRequest('1'), f.context);
  assert.equal(second.status, 200);
  assert.equal(f.storage.uploaded[0].path, `${f.row.upload_path}.part-0`);
  assert.equal(f.storage.uploaded[1].path, `${f.row.upload_path}.part-1`);
  assert.equal((await f.complete.POST(f.request('POST'), f.context)).status, 200);
  assert.deepEqual(f.storage.downloaded.map(part => part.bound), [size, 4]);
  assert.equal(f.storage.normalized[0].byteLength, size + 4);
  assert.equal(f.storage.deleted.length, 10);
});

test('failed or incomplete uploads release their slot and remove temporary objects', async () => {
  for (const options of [{ incomplete: true }, { invalidAudio: true }]) {
    const f = await libraryFixture({ status: 'pending', ...options });
    assert.equal((await f.complete.POST(f.request('POST'), f.context)).status, 400);
    assert.deepEqual(f.storage.uploaded, []);
    assert.ok(f.storage.deleted.includes(f.row.upload_path));
    assert.deepEqual(await (await f.catalog.GET(f.request('GET'))).json(), { sounds: [] });
  }
});


test('story narration cannot be placed in another project and native muting is derived on the server',async()=>{
 const foreign=await videoFixture({soundPath:`r2:audio/background-sounds/${owner}/${soundId}/elevenlabs-narration-${other}.m4a`});
 assert.equal((await foreign.send()).status,409);assert.deepEqual(foreign.storage.audio,[]);
 const own=await videoFixture({soundPath:`r2:audio/background-sounds/${owner}/${soundId}/elevenlabs-narration-${projectId}.m4a`});
 assert.equal((await own.send()).status,200);assert.equal(own.storage.encoded[0].muteOriginal,true);
});

test('offloaded video edits keep authorization and enqueue R2 references without buffering or encoding media',async()=>{
 const f=await videoFixture({offload:true});const response=await f.send();assert.equal(response.status,202);
 assert.equal((await response.json()).processing.status,'queued');assert.equal(f.storage.queued.length,1);
 const input=f.storage.queued[0];assert.equal(input.owner,owner);assert.equal(input.source,sourcePath);assert.equal(input.project,projectId);
 assert.deepEqual(f.storage.downloaded,[]);assert.deepEqual(f.storage.audio,[]);assert.deepEqual(f.storage.encoded,[]);assert.deepEqual(f.storage.uploads,[]);
 const denied=await videoFixture({offload:true,soundOwner:revision});assert.equal((await denied.send()).status,409);assert.equal(denied.storage.queued.length,0);
});
