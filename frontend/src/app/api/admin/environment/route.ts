import { authenticatedClient } from '@/lib/server/render-auth';
import { isPlatformAdmin } from '@/lib/server/billing-access';
import { environmentControl } from '@/lib/server/environment-control';
import { requestOrigin } from '@/lib/request-origin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };
async function handle(request: Request, write: boolean) {
  try {
    const { user } = await authenticatedClient(request);
    if (!isPlatformAdmin(user)) return Response.json({ error: 'Owner access required.' }, { status: 403, headers });
    if (write && request.headers.get('origin') !== requestOrigin(request))
      return Response.json({ error: 'Same-origin requests required.' }, { status: 403, headers });
    let body;
    if (write) {
      const raw = await request.text();
      if (Buffer.byteLength(raw) > 128 * 1024) return Response.json({ error: 'Request is too large.' }, { status: 413, headers });
      try { body = JSON.parse(raw); } catch { return Response.json({ error: 'Invalid changes.' }, { status: 400, headers }); }
    }
    const result = await environmentControl(write ? 'POST' : 'GET', body);
    return Response.json(result.data, { status: result.status, headers });
  } catch (error) {
    const unauthorized = error instanceof Error && error.message === 'AUTH_REQUIRED';
    return Response.json({ error: unauthorized ? 'Sign in with the owner account.' : 'The environment editor is unavailable. Your changes have not been confirmed; refresh to check their status.' }, { status: unauthorized ? 401 : 503, headers });
  }
}
export const GET = (request: Request) => handle(request, false);
export const PATCH = (request: Request) => handle(request, true);
