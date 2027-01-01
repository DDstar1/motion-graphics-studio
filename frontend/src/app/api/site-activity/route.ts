import { createHash } from "node:crypto";
import { requestOrigin } from "@/lib/request-origin";
import { authenticatedUser } from "@/lib/server/render-auth";
import { activityInput, recordActivity } from "@/lib/server/site-activity";
export const runtime = "nodejs";
const rates = new Map<string, { until: number; count: number }>();
export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request))
      return new Response(null, { status: 403 });
    if (
      request.headers.get("dnt") === "1" ||
      request.headers.get("sec-gpc") === "1"
    )
      return new Response(null, { status: 204 });
    if (!request.headers.get("content-type")?.startsWith("application/json"))
      return new Response(null, { status: 415 });
    const now = Date.now();
    // In-memory abuse limit; raw IPs are never retained in analytics.
    const key = createHash("sha256")
      .update(
        request.headers.get("x-forwarded-for")?.split(",")[0] ?? "unknown",
      )
      .digest("hex");
    const rate = rates.get(key);
    if (rate && rate.until > now && rate.count >= 120)
      return new Response(null, { status: 429 });
    if (rates.size > 5000)
      for (const [id, item] of rates) if (item.until <= now) rates.delete(id);
    if (!rates.has(key) && rates.size >= 10000)
      return new Response(null, { status: 429 });
    rates.set(
      key,
      rate && rate.until > now
        ? { ...rate, count: rate.count + 1 }
        : { until: now + 60000, count: 1 },
    );
    const reader = request.body?.getReader();
    if (!reader) return new Response(null, { status: 400 });
    let size = 0;
    const chunks: Uint8Array[] = [];
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > 2048) {
        await reader.cancel();
        return new Response(null, { status: 413 });
      }
      chunks.push(item.value);
    }
    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return new Response(null, { status: 400 });
    }
    const parsed = activityInput.safeParse(body);
    if (!parsed.success) return new Response(null, { status: 400 });
    let account: string | null = null;
    if (request.headers.has("authorization")) {
      try {
        account = (await authenticatedUser(request)).id;
      } catch {
        return new Response(null, { status: 401 });
      }
    }
    await recordActivity(parsed.data, account);
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    // Do not log request bodies, grants, or identifiers.
    return new Response(null, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
