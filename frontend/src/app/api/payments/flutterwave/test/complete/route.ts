import { flutterwaveReturn, flutterwaveWebhook } from '@/lib/server/flutterwave-payments';
export const runtime = 'nodejs';
export async function GET(request: Request) { return flutterwaveReturn(request, 'test'); }
export async function POST(request: Request) { return flutterwaveWebhook(request, 'test'); }
