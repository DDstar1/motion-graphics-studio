import { createHmac, timingSafeEqual } from "node:crypto";

const TTL_MS = 2 * 60 * 60 * 1000;

function secret() {
  const value = process.env.SUPABASE_SERVICE_KEY;
  if (!value) throw new Error("SUPABASE_SERVICE_KEY is not configured.");
  return value;
}

function payload(jobId: string, path: string, expiresAt: number, attemptId?: string) {
  return `${jobId}.${path}.${expiresAt}${attemptId ? `.${attemptId}` : ""}`;
}

export function createRenderDeliveryToken(jobId: string, path: string, attemptId?: string) {
  const expiresAt = Date.now() + TTL_MS;
  const token = createHmac("sha256", secret()).update(payload(jobId, path, expiresAt, attemptId)).digest("hex");
  return { expiresAt, token };
}

export function verifyRenderDeliveryToken(jobId: string, path: string, expiresAt: number, token: string, attemptId?: string) {
  if (!Number.isSafeInteger(expiresAt) || expiresAt < Date.now()) return false;
  const expected = createHmac("sha256", secret()).update(payload(jobId, path, expiresAt, attemptId)).digest("hex");
  try {
    return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(token, "hex"));
  } catch {
    return false;
  }
}

// A callback cannot downgrade a fenced attempt to the legacy protocol.
export function matchesRenderAttempt(job: { attempt_id?: string | null }, attemptId?: string) {
  return (job.attempt_id ?? null) === (attemptId ?? null);
}
