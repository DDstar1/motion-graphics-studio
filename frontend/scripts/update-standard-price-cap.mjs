// Ops script: set the Standard (INT8) render pool's maximum price per hour.
//
// The app reads the rental cap from the Vast worker group's own search filter
// (`dph_total <= X`); there is no copy of it in code. Only `dph_total` is
// changed — every other filter and the group's settings are kept as they are.
//
// Usage (from frontend/, with VASTAI_API_KEY in .env/.env.local):
//   NEW_MAX_DPH=0.55 node scripts/update-standard-price-cap.mjs
// Add DRY_RUN=1 to print the change without applying it.

import env from '@next/env';
import { vastSearchParams } from '../src/lib/vast-startup-policy.ts';
env.loadEnvConfig(process.cwd());

const STANDARD_ENDPOINT_ID = Number(process.env.VAST_STANDARD_ENDPOINT_ID ?? 38350);
const NEW_MAX_DPH = Number(process.env.NEW_MAX_DPH);
if (!Number.isFinite(NEW_MAX_DPH) || NEW_MAX_DPH <= 0 || NEW_MAX_DPH > 2)
  throw new Error('Set NEW_MAX_DPH to a dollars-per-hour value between 0 and 2.');

async function api(path, method = 'GET', body) {
  const r = await fetch('https://console.vast.ai/api/v0/' + path, {
    method,
    headers: { Authorization: 'Bearer ' + process.env.VASTAI_API_KEY, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.success === false) throw new Error('Vast ' + method + ' ' + path + ' failed: ' + r.status + ' ' + JSON.stringify(d).slice(0, 300));
  return d;
}

const groups = (await api('autojobs/')).results.filter(g => Number(g.endpoint_id) === STANDARD_ENDPOINT_ID);
if (!groups.length) throw new Error('No worker group found for endpoint ' + STANDARD_ENDPOINT_ID);

for (const group of groups) {
  const query = structuredClone(group.search_query);
  if (!query || typeof query !== 'object') throw new Error('Worker group ' + group.id + ' has no search_query to update');
  const before = query.dph_total?.lte ?? null;
  query.dph_total = { ...query.dph_total, lte: String(NEW_MAX_DPH) };
  const change = { group: group.id, endpoint: group.endpoint_id, dph_cap_before: before, dph_cap_after: NEW_MAX_DPH };
  if (process.env.DRY_RUN) { console.log('DRY RUN', JSON.stringify(change)); continue; }

  await api('autojobs/' + group.id + '/', 'PUT', {
    client_id: 'me',
    autojob_id: group.id,
    template_hash: group.template_hash,
    template_id: group.template_id,
    endpoint_name: group.endpoint_name,
    endpoint_id: group.endpoint_id,
    gpu_ram: group.gpu_ram,
    launch_args: group.launch_args,
    search_params: vastSearchParams(query),
  });

  const after = (await api('autojobs/')).results.find(g => g.id === group.id);
  console.log(JSON.stringify({ ...change, confirmed: after?.search_query?.dph_total ?? null }));
}
