import { VAST_VOLUME_BUDGET_HOURS, VAST_VOLUME_QUOTE_HOURS, volumeBudgetAmount } from "./vast-volume-budget.ts";
import { VAST_MODEL_CONTAINER_GB } from "./vast-model-volume-policy.ts";
import { affordableVastModelVolume } from "./vast-volume-price-policy.ts";

type Offer = Record<string, unknown>;
export const probeGb = 40;
export type VolumeObservation = {
  machine_id: number; observed_day: string; observed_at: string; gpu_name: string | null;
  available_gb: number | null; usd_per_gb_30d: number | null;
};

export function volumeObservations(hosts: Map<number, string | null>, offers: Offer[], timestamp: string) {
  const rows = new Map<number, VolumeObservation>();
  for (const [machine_id, gpu_name] of hosts) {
    rows.set(machine_id, { machine_id, gpu_name, observed_at: timestamp, observed_day: timestamp.slice(0, 10),
      available_gb: null, usd_per_gb_30d: null });
  }
  for (const offer of offers) {
    const row = rows.get(Number(offer.machine_id));
    if (!row || offer.external === true) continue;
    const capacity = volumeBudgetAmount(offer.disk_space);
    const rate = volumeBudgetAmount(offer.storage_cost);
    const total = volumeBudgetAmount(offer.storage_total_cost);
    if (capacity === null || rate === null || !(Number(offer.id) > 0)) {
      throw new Error("Incomplete volume quote");
    }
    if (capacity < probeGb) continue;
    const price = Math.max(rate, (total ?? 0) * VAST_VOLUME_QUOTE_HOURS / probeGb);
    if (row.usd_per_gb_30d === null || price < row.usd_per_gb_30d ||
        (price === row.usd_per_gb_30d && capacity > (row.available_gb ?? 0))) {
      row.usd_per_gb_30d = price;
      row.available_gb = Math.floor(capacity);
    }
  }
  return [...rows.values()];
}

export function volumeBudgetReport(rows: VolumeObservation[]) {
  const latest = new Map<number, VolumeObservation>();
  for (const row of rows) {
    const prior = latest.get(row.machine_id);
    if (!prior || Date.parse(row.observed_at) > Date.parse(prior.observed_at)) latest.set(row.machine_id, row);
  }
  const hosts = [...latest.values()].sort((a,b) => b.observed_at.localeCompare(a.observed_at));
  const sizes = [40, 80, 120].map(gb => {
    const prices = hosts.filter(h => h.usd_per_gb_30d !== null && (h.available_gb ?? 0) >= gb + VAST_MODEL_CONTAINER_GB)
      .map(h => Number(h.usd_per_gb_30d) * gb * VAST_VOLUME_BUDGET_HOURS / VAST_VOLUME_QUOTE_HOURS)
      .sort((a,b) => a - b);
    const n = prices.length;
    return { gb, count: n, withinCap: prices.filter(p => affordableVastModelVolume(p / VAST_VOLUME_BUDGET_HOURS)).length,
      average: n ? prices.reduce((a,b) => a + b, 0) / n : null,
      median: n ? (prices[Math.floor((n-1)/2)] + prices[Math.floor(n/2)]) / 2 : null };
  });
  return { hosts, sizes };
}
