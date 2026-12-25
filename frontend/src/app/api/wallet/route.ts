import { authenticatedClient } from "@/lib/server/render-auth";
import { isPaidGenerationEnabled, isPlatformAdmin } from "@/lib/server/billing-access";
import { ensureStarterCredit, StarterCreditError } from "@/lib/server/starter-credit";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const { client, user } = await authenticatedClient(request);
    await ensureStarterCredit(user.id);
    const { data, error } = await client.from("comfyTR_wallets")
      .select("balance_cents,reserved_cents,updated_at").eq("owner_id", user.id).maybeSingle();
    if (error) throw error;
    const billingEnabled = isPaidGenerationEnabled();
    const account = { ...(data ?? { balance_cents: 0, reserved_cents: 0 }), free_generation: !billingEnabled, is_admin: isPlatformAdmin(user) };
    if (!billingEnabled)
      return Response.json(account, { headers: { "Cache-Control": "private, no-store" } });
    const { data: claims, error: claimsError } = await client.from("comfyTR_free_clip_claims")
      .select("state").eq("owner_id", user.id).in("state", ["reserved", "consumed"]);
    if (claimsError) throw claimsError;
    const freeReserved = claims?.filter(claim => claim.state === "reserved").length ?? 0;
    const freeUsed = claims?.filter(claim => claim.state === "consumed").length ?? 0;
    return Response.json({ free_clips_remaining: Math.max(0, 8 - freeUsed - freeReserved), free_clips_reserved: freeReserved,
      ...account }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Wallet unavailable." }, { status: error instanceof StarterCreditError ? 503 : 401 });
  }
}
