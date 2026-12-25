import "server-only";
import { requestOrigin } from "@/lib/request-origin";
import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { adminClient } from "@/lib/server/admin";
import { getFlutterwaveMode, flutterwaveKeys, type FlutterwaveMode } from "@/lib/server/flutterwave-config";
import { flutterwaveTable, readPaymentJson } from "@/lib/server/flutterwave-payments";
import { liveNgnPerUsd } from "@/lib/server/exchange-rate";


const inputSchema = z.object({ amountNgn: z.number().positive().multipleOf(0.01) });

function message(error: unknown, fallback: string) {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  return fallback;
}

export async function flutterwaveCheckout(request: Request, fixedMode?: FlutterwaveMode) {
  try {
    const origin = request.headers.get("origin");
    if (!origin || origin !== requestOrigin(request)) return Response.json({ error: "Same-origin requests required." }, { status: 403 });
    const { user } = await authenticatedClient(request);
    const mode = fixedMode ?? await getFlutterwaveMode();
    const { secretKey } = flutterwaveKeys(mode);
    if (!secretKey)
      throw new Error(`Flutterwave ${mode} checkout is not configured yet.`);
    const { amountNgn } = inputSchema.parse(await readPaymentJson(request));
    const ngnPerUsd = await liveNgnPerUsd();
    const amountUsd = amountNgn / ngnPerUsd;
    if (amountUsd < 2 || amountUsd > 1000) throw new Error("Enter an amount between the displayed minimum and maximum.");
    const reference = `clipweave-${crypto.randomUUID().replace(/-/g, "")}`;
    const amountCents = Math.round(amountUsd * 100);
    const admin = adminClient();
    if (!user.email) throw new Error("A verified account email is required.");
    const orderId = crypto.randomUUID();
    const signal = AbortSignal.timeout(12000);
    const { error: insertError } = await admin.from(flutterwaveTable(mode)).insert({
      id: orderId, customer_email: user.email, product: "wallet_credit", verification_version: 2,
      owner_id: user.id, provider: "flutterwave", provider_reference: reference,
      amount_cents: amountCents, currency: "USD", paid_currency: "NGN", paid_amount: amountNgn, payment_mode: mode,
    }).abortSignal(signal);
    if (insertError) throw insertError;

    const redirectUrl = new URL(mode === "test" ? "/api/payments/flutterwave/test/complete" : "/api/payments/flutterwave/complete", requestOrigin(request)).toString();
    const checkout = await fetch("https://api.flutterwave.com/v3/payments", {
      method: "POST", signal,
      headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        tx_ref: reference, amount: amountNgn, currency: "NGN", redirect_url: redirectUrl,
        customer: { email: user.email, name: user.user_metadata?.full_name ?? user.email },
        meta: { clipweave_order_id: orderId, clipweave_owner_id: user.id, clipweave_product: "wallet_credit", clipweave_customer_email: user.email },
        customizations: { title: "Weavemotion wallet credit" },
      }),
    });
    const body = await checkout.json().catch(() => ({}));
    const checkoutUrl = body?.data?.link;
    if (!checkout.ok || typeof checkoutUrl !== "string") {
      await admin.from(flutterwaveTable(mode)).delete().eq("provider_reference", reference).eq("status", "pending").abortSignal(signal);
      throw new Error(typeof body?.message === "string" ? body.message : "Flutterwave could not start checkout.");
    }
    return Response.json({ checkoutUrl, sandbox: mode === "test" });
  } catch (error) {
    return Response.json({ error: message(error, "Checkout could not be started.") }, { status: error instanceof Error && error.message === "AUTH_REQUIRED" ? 401 : error instanceof z.ZodError ? 400 : 502 });
  }
}
