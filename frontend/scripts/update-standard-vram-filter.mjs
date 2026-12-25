// One-off ops script: raise the Standard (INT8) pool's minimum GPU VRAM filter.
//
// Why: a Full-Story render at "high" quality (0.9 MP) OOM'd on a 24 GB card
// ("Device limit: 23.52 GiB") — docs/VAST_OPERATIONS.md already notes that a
// Draft render (0.4 MP, the *smallest* tier) peaked at 23.5 GB, so 24 GB has
// never had real headroom for anything above Draft, especially across a
// multi-clip story where VRAM accumulates clip-to-clip. This bumps the
// Standard pool's `gpu_ram` search filter from >=24 GB to >=30 GB so renders
// land on cards with real headroom.
//
// Usage: VASTAI_API_KEY=... node frontend/scripts/update-standard-vram-filter.mjs
// Run from a machine/shell that holds the Vast account API key — this
// session has no such credential, so it cannot run this itself.

import env from '@next/env';
import { vastSearchParams } from '../src/lib/vast-startup-policy.ts';
env.loadEnvConfig(process.cwd());

const STANDARD_ENDPOINT_ID = Number(process.env.VAST_STANDARD_ENDPOINT_ID ?? 38350);
// Owner decision 2026-12-13: the Standard minimum stays at 24 GB. Pass
// NEW_MIN_GPU_RAM_GB explicitly to change it.
const NEW_MIN_GPU_RAM_GB = Number(process.env.NEW_MIN_GPU_RAM_GB ?? 24);

async function api(path, method = 'GET', body) {
  const r = await fetch('https://console.vast.ai/api/v0/' + path, {
    method,
    headers: { Authorization: 'Bearer ' + process.env.VASTAI_API_KEY, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const d = await r.json();
  if (!r.ok || d.success === false) throw new Error('Vast ' + method + ' ' + path + ' failed: ' + r.status + ' ' + JSON.stringify(d));
  return d;
}

const groups = (await api('autojobs/')).results.filter(g => Number(g.endpoint_id) === STANDARD_ENDPOINT_ID);
if (!groups.length) throw new Error('No worker group found for endpoint ' + STANDARD_ENDPOINT_ID);

for (const group of groups) {
  const query = structuredClone(group.search_query);
  if (!query || typeof query !== 'object') throw new Error('Worker group ' + group.id + ' has no search_query to update');
  const before = Number(query.gpu_ram?.gte ?? group.gpu_ram ?? 0);
  query.gpu_ram = { ...query.gpu_ram, gte: NEW_MIN_GPU_RAM_GB * 1000 };

  const updated = await api('autojobs/' + group.id + '/', 'PUT', {
    client_id: 'me',
    autojob_id: group.id,
    template_hash: group.template_hash,
    template_id: group.template_id,
    endpoint_name: group.endpoint_name,
    endpoint_id: group.endpoint_id,
    gpu_ram: NEW_MIN_GPU_RAM_GB,
    launch_args: group.launch_args,
    search_params: vastSearchParams(query),
  });
  if (updated.success === false) throw new Error('Vast rejected the gpu_ram update for group ' + group.id);

  console.log(JSON.stringify({ group: group.id, endpoint: group.endpoint_id, gpu_ram_before_gb: before / 1000, gpu_ram_after_gb: NEW_MIN_GPU_RAM_GB }));
}

console.log('Done. Existing running workers keep their current host until replaced; only future recruitment uses the new filter.');
