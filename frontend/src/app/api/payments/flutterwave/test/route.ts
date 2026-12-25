import { isPaidGenerationEnabled } from "@/lib/server/billing-access";
import { flutterwaveCheckout } from '@/lib/server/flutterwave-checkout';
export const runtime = 'nodejs';
// Requires the same authenticated account and same-origin checks as normal checkout.
export async function POST(request: Request) {
  if (!isPaidGenerationEnabled())
    return Response.json({ error: "Weavemotion is free. Wallet top-ups are closed." }, { status: 403 });
  return flutterwaveCheckout(request, 'test');
}
