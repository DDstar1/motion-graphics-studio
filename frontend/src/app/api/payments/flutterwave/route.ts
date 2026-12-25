import { flutterwaveCheckout } from '@/lib/server/flutterwave-checkout';
import { liveNgnPerUsd } from '@/lib/server/exchange-rate';
export const runtime = 'nodejs';
export async function GET() {
  try { return Response.json({ ngnPerUsd: await liveNgnPerUsd() }); }
  catch { return Response.json({ error: 'Live exchange rate is unavailable.' }, { status: 503 }); }
}
export async function POST(request: Request) {
  return flutterwaveCheckout(request);
}
