import { authenticatedClient } from '@/lib/server/render-auth';
import { isPlatformAdmin } from '@/lib/server/billing-access';

export const runtime = 'nodejs';

// The admin pages ask this before rendering. Anyone but the owner gets the
// same 404 as a missing page, so the admin area is not advertised.
export async function GET(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    if (isPlatformAdmin(user)) return new Response(null, { status: 204, headers: { 'Cache-Control': 'private, no-store' } });
  } catch { /* Signed out or invalid token: treated like any non-owner. */ }
  return new Response(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
}
