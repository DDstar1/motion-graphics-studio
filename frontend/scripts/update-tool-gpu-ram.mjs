// Ops script: set the describe/enhance tool worker group's `gpu_ram` — Vast's
// "estimated GPU RAM requirement" in GB, which its autoscaler applies on top of
// the search filter. It was 150, so the autoscaler found no offers at all
// (log: "|offers|:0") although the group's own search matched 16 GB cards.
//
// Usage (from frontend/, with VASTAI_API_KEY in .env):
//   NEW_GPU_RAM_GB=16 node scripts/update-tool-gpu-ram.mjs   (DRY_RUN=1 to preview)

import env from '@next/env';
import { vastSearchParams } from '../src/lib/vast-startup-policy.ts';
env.loadEnvConfig(process.cwd());

const GROUP_ID = Number(process.env.VAST_TOOL_WORKER_GROUP_ID ?? 50229);
const NEW_GPU_RAM_GB = Number(process.env.NEW_GPU_RAM_GB);
if (!Number.isFinite(NEW_GPU_RAM_GB) || NEW_GPU_RAM_GB < 4 || NEW_GPU_RAM_GB > 96)
  throw new Error('Set NEW_GPU_RAM_GB to a value between 4 and 96.');

async function api(path, method = 'GET', body) {
  const r = await fetch('https://console.vast.ai/api/v0/' + path, {
    method, headers: { Authorization: 'Bearer ' + process.env.VASTAI_API_KEY, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.success === false) throw new Error('Vast ' + method + ' ' + path + ' failed: ' + r.status + ' ' + JSON.stringify(d).slice(0, 300));
  return d;
}

const group = (await api('autojobs/')).results.find(g => g.id === GROUP_ID);
if (!group) throw new Error('Worker group ' + GROUP_ID + ' not found');
const change = { group: group.id, gpu_ram_before: group.gpu_ram, gpu_ram_after: NEW_GPU_RAM_GB };
if (process.env.DRY_RUN) { console.log('DRY RUN', JSON.stringify(change)); process.exit(0); }
await api('autojobs/' + group.id + '/', 'PUT', {
  client_id: 'me', autojob_id: group.id, template_hash: group.template_hash, template_id: group.template_id,
  endpoint_name: group.endpoint_name, endpoint_id: group.endpoint_id, gpu_ram: NEW_GPU_RAM_GB,
  launch_args: group.launch_args, search_params: vastSearchParams(group.search_query),
});
const after = (await api('autojobs/')).results.find(g => g.id === group.id);
console.log(JSON.stringify({ ...change, confirmed: after?.gpu_ram, search_query_unchanged: JSON.stringify(after?.search_query) === JSON.stringify(group.search_query) }));
