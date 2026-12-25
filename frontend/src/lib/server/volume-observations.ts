import "server-only";
import { adminClient } from "./admin.ts";
import { vastStorageRequest } from "./vast-model-volumes.ts";
import { probeGb, volumeObservations, volumeBudgetReport, type VolumeObservation } from "../volume-observations.ts";

const table = "comfyTR_vast_volume_observations";
type Offer = Record<string, unknown>;
const nextCheck = new Map<number, number>();

// Separate from purchase eligibility. This read must include expensive hosts,
// and a failed or truncated response must never count as unavailable storage.
export async function collectVolumeQuotes(offers: Offer[]) {
  const now = Date.now();
  const hosts = new Map<number, string | null>();
  for (const offer of offers) {
    const id = Number(offer.machine_id);
    if (!Number.isSafeInteger(id) || id <= 0 || (nextCheck.get(id) ?? 0) > now) continue;
    hosts.set(id, typeof offer.gpu_name === "string" ? offer.gpu_name.slice(0, 90) : null);
  }
  if (!hosts.size) return;
  const admin = adminClient();
  const entries = [...hosts];
  for (const id of hosts.keys()) nextCheck.set(id, now + 300_000);
  for (let i = 0; i < entries.length; i += 200) {
    const batch = new Map(entries.slice(i, i + 200));
    const result = await vastStorageRequest("volumes/search/", "POST", {
      machine_id: { in: [...batch.keys()] }, external: { eq: false },
      disk_space: { gte: probeGb }, allocated_storage: probeGb, limit: 1000,
      order: [["storage_cost", "asc"]],
    });
    if (!Array.isArray(result.offers) || result.offers.length >= 1000 || result.next_token ||
        Number(result.total_offers) > result.offers.length) throw new Error("Incomplete volume search");
    const rows = volumeObservations(batch, result.offers, new Date().toISOString());
    const { error } = await admin.from(table).upsert(rows, { onConflict: "observed_day,machine_id" });
    if (error) throw error;
    for (const id of batch.keys()) nextCheck.set(id, now + 6 * 3600_000);
  }
  for (const [id, expiry] of nextCheck) if (expiry <= now) nextCheck.delete(id);
}

// Pricing is advisory. Never block or fail a GPU rental for analytics.
export function observeVolumePrices(offers: Offer[]) {
  if (process.env.NODE_TEST_CONTEXT) return;
  void collectVolumeQuotes(offers).catch(() => console.warn("Vast volume pricing observation deferred"));
}

export async function readVolumeReport(since: Date, until: Date) {
  const admin = adminClient();
  const rows: VolumeObservation[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.rpc("comfyTR_latest_volume_quotes", {
      since_at: since.toISOString(), until_at: until.toISOString(),
    }).order("machine_id").range(offset, offset + 999);
    if (error || !Array.isArray(data)) throw new Error("Unavailable volume prices");
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return volumeBudgetReport(rows);
}
