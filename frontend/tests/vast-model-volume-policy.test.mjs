import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { availableVastModelVolumes, vastModelVolumeLaunchArgs, vastModelVolumeMount,
  vastModelVolumeLabel, VAST_MODEL_VOLUME_MOUNT, VAST_MODEL_VOLUME_PREPARE } from '../src/lib/vast-model-volume-policy.ts';
import { VAST_MODEL_ROOT } from '../src/lib/vast-passive-inspection.ts';

const row = (extra = {}) => ({ id: 123, machine_id: 150941, label: vastModelVolumeLabel('standard', 150941),
  disk_space: 80, status: 'running', instances: [], ...extra });
const volume = () => availableVastModelVolumes([row()], 'standard')[0];

test('only free account-owned caches with the matching machine, fidelity and size can be recruited', () => {
  assert.equal(volume().machineId, 150941);
  for (const bad of [{ machine_id: 99 }, { label: 'someone_elses_data' }, { disk_space: 40 },
    { status: 'offline' }, { status: 'creating' }, { status: null }, { instances: [567] },
    { instances: undefined }, { instances: {} }]) assert.equal(availableVastModelVolumes([row(bad)], 'standard').length, 0);
  assert.equal(availableVastModelVolumes([row()], 'enhanced').length, 0);
  assert.equal(availableVastModelVolumes([row(), row({ id: 124 })], 'standard').length, 0);
});

test('mount changes preserve quoted settings and cannot interpret flags inside environment values', () => {
  const original = `--disk 80 --env 'KEEP=hello --disk 999 $literal' --onstart-cmd "echo --link-volume 999"`;
  const configured = vastModelVolumeLaunchArgs(original, volume(), 80);
  assert.deepEqual(vastModelVolumeMount(configured), { id: 123, diskGb: 40 });
  assert.ok(configured.includes(`--env 'KEEP=hello --disk 999 $literal'`));
  assert.ok(configured.includes('echo --link-volume 999'));
  assert.ok(configured.includes(`--mount-path ${VAST_MODEL_VOLUME_MOUNT}`));
  assert.equal(vastModelVolumeLaunchArgs(configured, volume(), 80), configured, 'Repeated preference refreshes are idempotent');
  const fallback = vastModelVolumeLaunchArgs(configured, null, 80);
  assert.equal(vastModelVolumeMount(fallback), null);
  assert.match(fallback, /^--disk 80 /);
  assert.ok(fallback.includes("--onstart-cmd 'echo --link-volume 999'"));
});

test('legacy deep mounts migrate to /data with an idempotent startup bridge', () => {
  const legacy = `--disk 40 --link-volume 123 --mount-path ${VAST_MODEL_ROOT}`;
  const configured = vastModelVolumeLaunchArgs(legacy, volume(), 80);
  assert.match(configured, /--mount-path \/data\b/);
  assert.ok(configured.includes('mountpoint -q /data'));
  assert.ok(configured.includes(`ln -sfn /data ${VAST_MODEL_ROOT}`));
  assert.equal(vastModelVolumeLaunchArgs(configured, volume(), 80), configured);
  const switched = vastModelVolumeLaunchArgs(configured, { ...volume(), id: 456 }, 80);
  assert.deepEqual(vastModelVolumeMount(switched), { id: 456, diskGb: 40 });
  const fallback = vastModelVolumeLaunchArgs(configured, null, 80);
  assert.equal(fallback.includes('mountpoint'), false);
  assert.equal(fallback.includes('--onstart-cmd'), false);
});

test('missing volume stops the actual shell startup before any download or directory creation', () => {
  const directory = mkdtempSync(join(tmpdir(), 'clipweave-volume-guard-'));
  writeFileSync(join(directory, 'mountpoint'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  try {
    const result = spawnSync('bash', ['-c', VAST_MODEL_VOLUME_PREPARE + 'echo DOWNLOAD_STARTED'],
      { encoding: 'utf8', env: { ...process.env, PATH: directory + ':' + process.env.PATH } });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /CLIPWEAVE_MODEL_VOLUME_MISSING/);
    assert.equal(result.stdout.includes('DOWNLOAD_STARTED'), false);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('foreign mounts, incomplete mount arguments and duplicate options keep their binding protected', () => {
  for (const args of [`--link-volume 123 --mount-path /important --disk 40`,
    `--env '-v V.123:/important' --disk 80`, '--create-volume 77 --disk 80',
    `--env='-v V.123:/important' --disk 80`,
    `--link-volume 123 --mount-path ${VAST_MODEL_ROOT} --disk 40 --disk 80`,
    '--env "unterminated']) assert.throws(() => vastModelVolumeLaunchArgs(args, volume(), 80));
});

test('worker arguments after --args remain unchanged and do not override mount planning', () => {
  const configured = vastModelVolumeLaunchArgs('--disk 80 --args --disk 999 --link-volume 999', volume(), 80);
  assert.deepEqual(vastModelVolumeMount(configured), { id: 123, diskGb: 40 });
  assert.ok(configured.endsWith('--args --disk 999 --link-volume 999'));
});

test('runtime volumes keep full temporary model disk and tell the worker where the software cache is', async () => {
  const { availableVastRuntimeVolumes, vastRuntimeVolumeLabel, VAST_RUNTIME_VOLUME_PREPARE, VAST_MODEL_TEMPORARY_PREPARE } =
    await import('../src/lib/vast-model-volume-policy.ts');
  const runtime = availableVastRuntimeVolumes([{ id: 77, machine_id: 5, label: vastRuntimeVolumeLabel(5), disk_space: 12,
    status: 'created', instances: [], storage_total_cost: 0.003 }], 'standard')[0];
  assert.equal(runtime.kind, 'runtime');
  assert.equal(availableVastRuntimeVolumes([{ id: 77, machine_id: 5, label: vastRuntimeVolumeLabel(5), disk_space: 12,
    status: 'created', instances: [9] }], 'standard').length, 0);
  assert.equal(availableVastRuntimeVolumes([row()], 'standard').length, 0);
  const configured = vastModelVolumeLaunchArgs('--disk 80', runtime, 120);
  assert.deepEqual(vastModelVolumeMount(configured), { id: 77, diskGb: 120 });
  assert.ok(configured.includes(VAST_RUNTIME_VOLUME_PREPARE.trim().slice(0, 40)));
  assert.ok(configured.includes('CLIPWEAVE_TEMP_MODEL_PATH_LINKED'));
  assert.ok(!configured.includes('ln -sfn /data'), 'models must never live on the software volume');
  // Re-applying to temporary disk removes the runtime prefix again.
  const back = vastModelVolumeLaunchArgs(configured, null, 120);
  assert.ok(!back.includes('CLIPWEAVE_RUNTIME_PERSISTENT'));
  assert.ok(VAST_MODEL_TEMPORARY_PREPARE.length > 0);
});

test('persistent volumes are off in production code until the owner switches them on', async () => {
  const { PERSISTENT_VOLUMES, vastModelVolumesEnabled, vastRuntimeVolumesEnabled } = await import('../src/lib/vast-model-volume-policy.ts');
  const saved = { ...process.env };
  try {
    Object.assign(process.env, { VAST_MODEL_VOLUMES_ENABLED: 'true', VAST_RUNTIME_VOLUMES_ENABLED: 'true' });
    assert.equal(PERSISTENT_VOLUMES.enabled, false);
    assert.equal(vastModelVolumesEnabled(), false, 'env switches cannot turn volumes on by themselves');
    assert.equal(vastRuntimeVolumesEnabled(), false);
  } finally { process.env = saved; }
});
