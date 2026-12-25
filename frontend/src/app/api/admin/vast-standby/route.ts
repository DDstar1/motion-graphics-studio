import { authenticatedClient } from "@/lib/server/render-auth";
import { isPlatformAdmin } from "@/lib/server/billing-access";
import { adminClient } from "@/lib/server/admin";
import { summarizeStandbyEvents, type WorkerEvent } from "@/lib/vast-standby-metrics";
import { getVastModelVolumeBudget } from "@/lib/server/vast-volume-enrollment";
import { getVastModelPreparationStatus } from "@/lib/server/vast-model-preparation";

export const runtime = "nodejs";
export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const { user } = await authenticatedClient(request);
    if (!isPlatformAdmin(user)) return Response.json({ error: "Owner access required." }, { status: 403, headers });
    const params = new URL(request.url).searchParams;
    const days = Number(params.get("days") ?? 30);
    if (![1, 7, 30, 90].includes(days)) return Response.json({ error: "Choose 1, 7, 30 or 90 days." }, { status: 400, headers });
    const until = new Date(), since = new Date(until.getTime() - days * 86400_000);
    const admin = adminClient(), events: (WorkerEvent & { id: number })[] = [];
    for (let offset = 0; ; offset += 1000) {
      if (offset >= 50000) return Response.json({ error: "Too many events. Select a shorter period." }, { status: 400, headers });
      const { data, error } = await admin.from("comfyTR_vast_worker_events").select("*")
        .gte("occurred_at", since.toISOString()).lte("occurred_at", until.toISOString())
        .order("occurred_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 999);
      if (error) throw error;
      events.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    const before = params.get("before");
    if (before && !/^\d+$/.test(before)) return Response.json({ error: "Invalid log cursor." }, { status: 400, headers });
    const logs = events.filter(e => !before || BigInt(e.id) < BigInt(before)).slice(0, 100);
    return Response.json({ since: since.toISOString(), until: until.toISOString(),
      summary: summarizeStandbyEvents(events, days), logs,
      model_volume_budget: await getVastModelVolumeBudget(),
      model_preparation: await getVastModelPreparationStatus(),
      next_before: logs.length === 100 ? String(logs[logs.length - 1].id) : null }, { headers });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    return Response.json({ error: auth ? "Sign in required." : "Could not load standby history." }, { status: auth ? 401 : 500, headers });
  }
}
