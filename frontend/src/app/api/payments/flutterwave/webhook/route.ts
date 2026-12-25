import { flutterwaveWebhook } from '@/lib/server/flutterwave-payments';
export const runtime = 'nodejs';
// Legacy alias is permanently LIVE.
export async function POST(request: Request) { return flutterwaveWebhook(request, 'live'); }
