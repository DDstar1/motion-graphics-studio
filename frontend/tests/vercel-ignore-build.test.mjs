import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildDecision, isDocumentationPath } from '../scripts/vercel-ignore-build.mjs';

const script = fileURLToPath(new URL('../scripts/vercel-ignore-build.mjs', import.meta.url));
async function fixture(run) {
  const folder = await mkdtemp(join(tmpdir(), 'clipweave-vercel-ignore-'));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: folder, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const save = async (path, content = 'synthetic fixture\n') => {
    const target = join(folder, path);
    await mkdir(resolve(target, '..'), { recursive: true });
    await writeFile(target, content);
  };
  const commit = message => {
    git('add', '--all');
    git('-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  try {
    git('init');
    git('config', 'user.name', 'Synthetic Build Test');
    git('config', 'user.email', 'synthetic@example.invalid');
    await save('frontend/src/app/page.tsx');
    await save('README.md');
    const previous = commit('initial synthetic fixture');
    const cwd = join(folder, 'frontend');
    await run({ git, save, commit, previous, cwd, folder });
  } finally {
    // This uniquely-created fixture is the only recursive cleanup target.
    assert.ok(resolve(folder).startsWith(resolve(tmpdir()) + '\\') || resolve(folder).startsWith(resolve(tmpdir()) + '/'));
    assert.ok(folder.includes('clipweave-vercel-ignore-'));
    await rm(folder, { recursive: true, force: true });
  }
}

test('first branch, invalid metadata and unknown errors require a build without executing shell text', () => {
  for (const env of [{}, { VERCEL_GIT_PREVIOUS_SHA: '', VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40) },
    { VERCEL_GIT_PREVIOUS_SHA: '--help', VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40) },
    { VERCEL_GIT_PREVIOUS_SHA: 'a'.repeat(40), VERCEL_GIT_COMMIT_SHA: '$(secret)' }]) {
    const result = buildDecision({ env, runGit: () => { throw new Error('Invalid metadata must not invoke git'); } });
    assert.equal(result.skip, false);
  }
  assert.equal(buildDecision({ env: { VERCEL_GIT_PREVIOUS_SHA: 'a'.repeat(40), VERCEL_GIT_COMMIT_SHA: 'b'.repeat(40) },
    runGit: () => { throw new Error('Synthetic git failure'); } }).skip, false);
});

test('the documentation allowlist builds for unknown markdown and executable paths', () => {
  for (const path of ['README.md', 'frontend/AGENTS.md', 'workers/video-render/CHANGELOG.md',
    'docs/research/incident.md', 'frontend/docs/operations.md']) assert.equal(isDocumentationPath(path), true, path);
  for (const path of ['frontend/src/page.tsx', 'frontend/package-lock.json', 'docs/diagram.png',
    'frontend/src/runtime.md', 'docs/runtime.sh', '/README.md', 'docs/../README.md',
    'docs//note.md', 'docs/note.md\nfrontend/src/app/page.tsx', 'docs\\note.md'])
    assert.equal(isDocumentationPath(path), false, path);
});

test('actual repository docs-only changes skip from frontend root; CLI exits zero', async () => fixture(async v => {
  await v.save('docs/operations.md');
  await v.save('frontend/README.md');
  const current = v.commit('documentation only');
  const env = { ...process.env, VERCEL_GIT_PREVIOUS_SHA: v.previous, VERCEL_GIT_COMMIT_SHA: current };
  assert.equal(buildDecision({ env, cwd: v.cwd }).skip, true);
  const result = spawnSync(process.execPath, [script], { cwd: v.cwd, env, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
}));

test('actual source, mixed changes and rename-to-documentation always build', async () => fixture(async v => {
  await v.save('frontend/src/app/page.tsx', 'changed source\n');
  await v.save('docs/operations.md');
  const current = v.commit('mixed source and docs');
  assert.equal(buildDecision({ env: { VERCEL_GIT_PREVIOUS_SHA: v.previous, VERCEL_GIT_COMMIT_SHA: current }, cwd: v.cwd }).skip, false);
  v.git('mv', 'frontend/src/app/page.tsx', 'frontend/src/app/README.md');
  const renamed = v.commit('source renamed into docs');
  assert.equal(buildDecision({ env: { VERCEL_GIT_PREVIOUS_SHA: current, VERCEL_GIT_COMMIT_SHA: renamed }, cwd: v.cwd }).skip, false);
}));

test('missing history, checkout mismatch and no changes build; CLI exits one without fatal git output', async () => fixture(async v => {
  const env = { ...process.env, VERCEL_GIT_PREVIOUS_SHA: 'f'.repeat(40), VERCEL_GIT_COMMIT_SHA: v.previous };
  const result = spawnSync(process.execPath, [script], { cwd: v.cwd, env, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 1);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /Build required/);
  assert.equal(buildDecision({ env: { ...env, VERCEL_GIT_PREVIOUS_SHA: v.previous }, cwd: v.cwd }).skip, false);
  await v.save('README.md', 'new doc\n');
  const current = v.commit('another checkout');
  assert.notEqual(current, v.previous);
  assert.equal(buildDecision({ env: { VERCEL_GIT_PREVIOUS_SHA: v.previous, VERCEL_GIT_COMMIT_SHA: v.previous }, cwd: v.cwd }).skip, false);
}));
