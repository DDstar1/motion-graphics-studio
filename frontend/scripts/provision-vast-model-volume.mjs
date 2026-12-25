// Operator CLI uses exactly the same global budget/reservations as real renders.
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { prepareVastModelVolume } from '../src/lib/server/vast-volume-enrollment.ts';

const args = new Map();
for (let i = 2; i < process.argv.length; i++) {
  const flag = process.argv[i];
  if (!['--machine', '--profile', '--kind', '--receipt', '--apply'].includes(flag) || args.has(flag)) throw new Error('Invalid enrollment arguments');
  args.set(flag, flag === '--apply' ? true : process.argv[++i]);
}
const machineId = Number(args.get('--machine')), profile = args.get('--profile') ?? 'standard';
// --kind runtime buys a 12 GB worker software volume instead of a full-model volume.
const kind = args.get('--kind') ?? 'models';
if (!Number.isSafeInteger(machineId) || machineId <= 0 || !['standard', 'enhanced'].includes(profile) || !['models', 'runtime'].includes(kind))
  throw new Error('Specify a positive machine ID, valid fidelity and storage kind');
const result = await prepareVastModelVolume(profile, machineId, args.get('--apply') === true, kind);
const report = { checkedAt: new Date().toISOString(), machineId, profile, kind, ...result };
if (args.get('--receipt')) await writeFile(resolve(String(args.get('--receipt'))), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify(report, null, 2));
if (['unavailable', 'unconfirmed', 'lease_busy'].includes(result.status)) process.exitCode = 1;
