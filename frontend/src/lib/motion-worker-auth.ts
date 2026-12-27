import type { MotionInstance } from "./motion-worker-allocation.ts";

export class MotionWorkerAuthenticationError extends Error {
  constructor() { super("The motion render worker rejected its configured credentials. Your project is saved. Repair the worker configuration before retrying."); }
}
/** Only accept the named key from the authenticated Vast inventory; never evaluate shell text. */
export function motionInstanceApiKey(environment: unknown): string | undefined {
  if (typeof environment === "string") {
    try { return motionInstanceApiKey(JSON.parse(environment)); } catch { return undefined; }
  }
  let value: unknown;
  if (Array.isArray(environment)) {
    for (const entry of environment) {
      if (Array.isArray(entry) && entry[0] === "MOTION_WORKER_API_KEY") value = entry[1];
    }
  } else if (environment && typeof environment === "object") {
    value = (environment as Record<string, unknown>).MOTION_WORKER_API_KEY;
  }
  return typeof value === "string" && value.trim() && !/[\r\n]/.test(value) ? value : undefined;
}

/** Liveness is not readiness: authenticate before trusting a worker for submissions or polling. */
export async function authenticatedMotionWorker(instance: MotionInstance, endpointKey: string,
  request: typeof fetch = fetch): Promise<{ url: string; key: string } | null> {
  if (!instance.url) return null;
  let response: Response;
  try { response = await request(`${instance.url}/healthz`, { cache: "no-store", signal: AbortSignal.timeout(8000) }); }
  catch { return null; }
  const health = await response.json().catch(() => null);
  if (!response.ok || health?.ok !== true || health.service !== "motion-graphics-worker-vast") return null;
  const keys = [...new Set([instance.apiKey, endpointKey].filter((key): key is string => typeof key === "string" && !!key.trim()))];
  let rejected = false;
  for (const key of keys) {
    const options: RequestInit = { headers: { Authorization: `Bearer ${key}` }, cache: "no-store", signal: AbortSignal.timeout(8000) };
    try { response = await request(`${instance.url}/readyz`, options); } catch { return null; }
    if ([401, 403, 503].includes(response.status)) { rejected = true; continue; }
    if (response.ok) {
      const ready = await response.json().catch(() => null);
      if (ready?.ok === true && ready.service === "motion-graphics-worker-vast") return { url: instance.url, key };
      return null;
    }
    if (response.status !== 404) return null;
    // Older deployed images lack /readyz. This authenticated, read-only request creates no job.
    try { response = await request(`${instance.url}/v1/jobs/__authentication_probe__`, options); } catch { return null; }
    if ([401, 403, 503].includes(response.status)) { rejected = true; continue; }
    const body = await response.json().catch(() => null);
    if (response.status === 404 && body?.detail === "Job not found") return { url: instance.url, key };
    return null;
  }
  if (rejected) throw new MotionWorkerAuthenticationError();
  return null;
}
