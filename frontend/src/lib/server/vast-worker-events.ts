import "server-only";
import { adminClient } from "./admin.ts";
import type { WorkerEvent } from "../vast-standby-metrics.ts";

export async function logVastWorkerEvent(event: WorkerEvent & { event_key?: string; profile?: string }) {
  const { error } = await adminClient().from("comfyTR_vast_worker_events").insert({
    ...event, event_key: event.event_key ?? crypto.randomUUID(), profile: event.profile ?? "standard",
    occurred_at: event.occurred_at ?? new Date().toISOString(),
  });
  // Duplicate keys are successful replay of a durable action intent.
  if (error && error.code !== "23505") throw error;
}
