import { readFile } from 'node:fs/promises';
import { authenticatedClient } from '@/lib/server/render-auth';
import { isPlatformAdmin } from '@/lib/server/billing-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization' };

export async function GET(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    if (!isPlatformAdmin(user)) return Response.json({ error: 'Owner access required.' }, { status: 403, headers });
    const raw = await readFile('/app/monitoring/status.json', 'utf8');
    if (raw.length > 200_000) throw new Error('Invalid snapshot');
    const data = JSON.parse(raw);
    const age = Date.now() - Date.parse(data.checkedAt);
    if (!Number.isFinite(age)) throw new Error('Invalid snapshot time');
    return Response.json({ ...data, stale: age > 120_000 || age < -60_000, runningRevision: process.env.APP_REVISION ?? null }, { headers });
  } catch (error) {
    const unauthenticated = error instanceof Error && error.message === 'AUTH_REQUIRED';
    return Response.json({ error: unauthenticated ? 'Sign in with the owner account.' : 'VPS telemetry is unavailable. The collector may be offline.' }, { status: unauthenticated ? 401 : 503, headers });
  }
}
