import "server-only";
import { adminClient } from "./admin.ts";
import { buildVastHostHistory, recoveryFaultEvents, VAST_HOST_FAULT_REASONS, VAST_HOST_FAULT_WINDOW_MS,
  type VastHostHistory } from "../vast-host-ranking.ts";

const HISTORY_EVENTS = ["worker_ready", "worker_removed", "startup_failure_detected", "startup_worker_removed", "passive_availability"];

type Row = Record<string, unknown>;

async function readAllHistory(pageSize: number, page: (after?: string) => PromiseLike<{
  data: Row[] | null; error: unknown;
}>) {
  const rows: Row[] = [], cursors = new Set<string>();
  let after: string | undefined;
  for (;;) {
    const result = await page(after);
    if (result.error || !Array.isArray(result.data)) throw new Error("History unavailable");
    rows.push(...result.data);
    if (result.data.length < pageSize) return rows;
    const last = result.data.at(-1)?.id;
    if ((typeof last !== "string" && typeof last !== "number") || !String(last) || cursors.has(String(last)))
      throw new Error("History pagination did not advance");
    after = String(last);
    cursors.add(after);
  }
}

// Called behind the recruitment selector's existing one-minute coalescing cache.
// Page sizes bound each response, not the lifetime history. An incomplete scan
// degrades to neutral ranking rather than pretending a partial history is complete.
export async function loadVastHostHistory(profile: "standard" | "enhanced", now: number): Promise<{
  history: Map<number, VastHostHistory>; available: boolean;
}> {
  try {
    const admin = adminClient();
    const [jobs, events, recoveries] = await Promise.all([
      readAllHistory(200, after => {
        const query = admin.from("comfyTR_render_jobs").select("id,status,render_profile,completed_at,worker_metadata")
          .eq("status", "completed").eq("render_profile", profile).like("runpod_job_id", "vast:%")
          .order("id", { ascending: true }).limit(200);
        return after ? query.gt("id", after) : query;
      }),
      readAllHistory(500, after => {
        const query = admin.from("comfyTR_vast_worker_events").select("id,event_key,event,instance_id,occurred_at,details")
          .eq("profile", profile).in("event", HISTORY_EVENTS).order("id", { ascending: true }).limit(500);
        return after ? query.gt("id", after) : query;
      }),
      admin.from("comfyTR_vast_worker_recovery").select("instance_id,machine_id,requested_at,reason")
        .eq("profile", profile).in("reason", VAST_HOST_FAULT_REASONS)
        .gte("requested_at", new Date(now - VAST_HOST_FAULT_WINDOW_MS).toISOString()).limit(1000)
        .then(result => { if (result.error) throw result.error; return (result.data ?? []) as Row[]; }),
    ]);
    return { history: buildVastHostHistory(jobs, [...events, ...recoveryFaultEvents(recoveries, now)], profile, now), available: true };
  } catch {
    console.warn("Vast host history unavailable; using offer verification and cost ranking");
    return { history: new Map(), available: false };
  }
}
