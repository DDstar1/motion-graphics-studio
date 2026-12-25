import { requestOrigin } from "@/lib/request-origin";
import { authenticatedClient } from '@/lib/server/render-auth';
import { isPlatformAdmin } from '@/lib/server/billing-access';
import { usageTrackingConfigured } from '@/lib/server/generation-usage';
import { generations, summarize, type AdminUser, type RenderRow, type UsageRow, type VoiceGenerationRow } from '@/lib/admin-analytics';
import { readVolumeReport } from '@/lib/server/volume-observations';
import { fixedRenderRate } from '@/lib/server/render-pricing';
import { adminClient } from '@/lib/server/admin';

async function analyticsSince() {
  const { data, error } = await adminClient().from('comfyTR_payment_settings').select('analytics_since').eq('id', true).maybeSingle();
  if (error) throw error;
  return data?.analytics_since ? new Date(data.analytics_since) : null;
}

export const runtime = 'nodejs';

function configuredCommission(value: string | undefined, fallback: number) {
  const cents = Number(value);
  return Number.isFinite(cents) && cents >= 0 ? cents : fallback;
}

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const { client, user } = await authenticatedClient(request);
    if (!isPlatformAdmin(user)) return Response.json({ error: 'Owner access required.' }, { status: 403, headers });
    const params = new URL(request.url).searchParams;
    const days = Number(params.get('days') ?? 30);
    if (![7, 30, 90, 365].includes(days)) return Response.json({ error: 'Invalid date range.' }, { status: 400, headers });
    const until = new Date();
    // A reset moves the start of every period forward; nothing is deleted.
    const resetAt = await analyticsSince();
    const periodStart = new Date(until.getTime() - days * 86400000);
    const since = resetAt && resetAt > periodStart ? resetAt : periodStart;
    async function records<T>(dataset: string): Promise<T[]> {
      const rows: T[] = [];
      for (let offset = 0; offset < 50000; offset += 1000) {
        const { data, error } = await client.rpc('comfyTR_admin_records', {
          dataset, since_at: since.toISOString(), until_at: until.toISOString(), page_offset: offset,
        });
        if (error) throw error;
        if (!Array.isArray(data)) throw new Error('Invalid analytics data.');
        rows.push(...data);
        if (data.length < 1000) return rows;
      }
      throw new Error('Too many records. Select a shorter date range.');
    }
    const [users, renders, usage, voices, payments, wallets, fixedRate, volumePricing] = await Promise.all([
      records<Omit<AdminUser, 'balance_cents'>>('users'),
      records<RenderRow>('renders'),
      records<UsageRow>('usage'),
      records<VoiceGenerationRow>('voices'),
      records<{ owner_id: string; amount_cents: number }>('payments'),
      records<{ owner_id: string; balance_cents: number; reserved_cents: number }>('wallets'),
      fixedRenderRate(client),
      readVolumeReport(since, until).catch(() => null),
    ]);
    const rows = generations(renders, usage, voices, fixedRate);
    const balances = new Map(wallets.map(wallet => [wallet.owner_id, Number(wallet.balance_cents)]));
    const usersWithBalances: AdminUser[] = users.map(user => ({ ...user, balance_cents: balances.get(user.id) ?? 0 }));
    return Response.json({ volumePricing, users: usersWithBalances, generations: rows, summary: summarize(rows),
      deposits: payments.reduce((sum, row) => sum + Number(row.amount_cents), 0),
      walletLiability: wallets.reduce((sum, row) => sum + Number(row.balance_cents) + Number(row.reserved_cents), 0),
      trackingConfigured: usageTrackingConfigured(), runpodRateCentsPerHour: fixedRate, since: since.toISOString(), until: until.toISOString(), analyticsSince: resetAt?.toISOString() ?? null,
      commissionTargets: {
        vast: configuredCommission(process.env.VAST_PROFIT_CENTS, 10),
        runpod: configuredCommission(process.env.CLIPWEAVE_MARGIN_CENTS, 30),
      },
      netProfit: null,
    }, { headers });
  } catch (error) {
    const unauthorized = error instanceof Error && error.message === 'AUTH_REQUIRED';
    return Response.json({ error: unauthorized ? 'Sign in with the owner account.' : 'Analytics unavailable. Check the admin migration and server configuration.' }, { status: unauthorized ? 401 : 503, headers });
  }
}


// Owner only: { reset: true } counts analytics from now on; { reset: false }
// undoes it and shows the full history again.
export async function POST(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const { user } = await authenticatedClient(request);
    if (!isPlatformAdmin(user)) return Response.json({ error: 'Owner access required.' }, { status: 403, headers });
    if (request.headers.get('origin') !== requestOrigin(request)) return Response.json({ error: 'Same-origin requests required.' }, { status: 403, headers });
    const body = await request.json().catch(() => ({}));
    if (typeof body.reset !== 'boolean') return Response.json({ error: 'Expected { reset: boolean }.' }, { status: 400, headers });
    const analyticsSince = body.reset ? new Date().toISOString() : null;
    const { error } = await adminClient().from('comfyTR_payment_settings')
      .update({ analytics_since: analyticsSince, updated_at: new Date().toISOString(), updated_by: user.id }).eq('id', true);
    if (error) throw error;
    return Response.json({ analyticsSince }, { headers });
  } catch (error) {
    const unauthorized = error instanceof Error && error.message === 'AUTH_REQUIRED';
    return Response.json({ error: unauthorized ? 'Sign in with the owner account.' : 'Analytics could not be reset.' }, { status: unauthorized ? 401 : 503, headers });
  }
}
