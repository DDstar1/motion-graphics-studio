import "server-only";

export class FalAudioError extends Error {
  constructor(message: string, public readonly status: number = 503) { super(message); this.name = "FalAudioError"; }
  get confirmedRejection() { return this.status === 402 || this.status === 422; }
}

function falKey() {
  const key = process.env.FAL_API_KEY?.trim();
  if (!key) throw new FalAudioError("fal.ai is not configured. Add FAL_API_KEY to the server environment.", 503);
  return key;
}

type QueuedJob = { requestId: string; statusUrl: string; responseUrl: string };

export async function falQueueSubmit(endpointId: string, input: Record<string, unknown>): Promise<QueuedJob> {
  const key = falKey();
  const response = await fetch(`https://queue.fal.run/${endpointId}`, {
    method: "POST",
    headers: { Authorization: `Key ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new FalAudioError(`fal.ai ${endpointId} submit failed: HTTP ${response.status} — ${body.slice(0, 300)}`, response.status);
  }
  const queued = await response.json() as { request_id: string; status_url?: string; response_url?: string };
  return {
    requestId: queued.request_id,
    statusUrl: queued.status_url ?? `https://queue.fal.run/${endpointId}/requests/${queued.request_id}/status`,
    responseUrl: queued.response_url ?? `https://queue.fal.run/${endpointId}/requests/${queued.request_id}`,
  };
}

export async function falQueuePoll<T = unknown>(job: QueuedJob, timeoutMs = 300_000): Promise<T> {
  const key = falKey();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 3000));
    const statusRes = await fetch(job.statusUrl, { headers: { Authorization: `Key ${key}` }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!statusRes?.ok) continue;
    const status = await statusRes.json() as { status: string };
    if (status.status === "COMPLETED") break;
    if (status.status === "FAILED") throw new FalAudioError("fal.ai audio generation failed.");
  }
  if (Date.now() >= deadline) throw new FalAudioError("fal.ai audio generation timed out.");
  const resultRes = await fetch(job.responseUrl, { headers: { Authorization: `Key ${key}` }, signal: AbortSignal.timeout(30_000) });
  if (!resultRes.ok) throw new FalAudioError(`Could not fetch fal.ai result: HTTP ${resultRes.status}`);
  return resultRes.json() as Promise<T>;
}

export async function falDownloadAudio(url: string, maxBytes = 25 * 1024 * 1024): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new FalAudioError(`Could not download fal.ai audio: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.byteLength || bytes.byteLength > maxBytes) throw new FalAudioError("fal.ai returned an invalid audio size.");
  return bytes;
}

export async function falGenerateAudio<T = unknown>(endpointId: string, input: Record<string, unknown>, timeoutMs = 300_000): Promise<T> {
  const job = await falQueueSubmit(endpointId, input);
  return falQueuePoll<T>(job, timeoutMs);
}

let balanceCache: { until: number; balance: number } | undefined;
const FAL_LOW_BALANCE_THRESHOLD = 2.0;

export async function falBalance(): Promise<number> {
  if (balanceCache && balanceCache.until > Date.now()) return balanceCache.balance;
  let key: string;
  try { key = falKey(); } catch { balanceCache = { until: Date.now() + 60_000, balance: 0 }; return 0; }
  try {
    const res = await fetch("https://rest.alpha.fal.ai/billing/balance", {
      headers: { Authorization: `Key ${key}` }, signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) { balanceCache = { until: Date.now() + 30_000, balance: 0 }; return 0; }
    const data = await res.json() as { balance?: number; amount?: number };
    const balance = data.balance ?? data.amount ?? 0;
    balanceCache = { until: Date.now() + 120_000, balance };
    return balance;
  } catch { balanceCache = { until: Date.now() + 30_000, balance: 0 }; return 0; }
}

export function falBalanceSufficient(balance: number) { return balance >= FAL_LOW_BALANCE_THRESHOLD; }
