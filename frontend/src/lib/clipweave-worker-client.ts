import { request } from "node:https";

export class ClipweaveWorkerRequestError extends Error {
  readonly workerRejectedSubmission: boolean;
  /** The worker provably never received a complete request, so it cannot have started it. */
  readonly requestUndelivered: boolean;
  readonly status: number | undefined;
  constructor(status: number | undefined, workerError?: string, undelivered = false, message?: string) {
    super(message ?? `Weavemotion worker request failed (${status}).`);
    this.status = status;
    // This exact response is emitted before admission by the authenticated
    // worker. Transport failures and generic 5xx responses remain ambiguous.
    this.workerRejectedSubmission = status === 409 && workerError === "Worker is busy";
    // The worker answers 400 "Invalid render request" only when it could not
    // parse the body (e.g. truncated in transit), before admitting anything.
    this.requestUndelivered = undelivered || status === 400 && workerError === "Invalid render request";
  }
}

// A private trust anchor verifies the worker certificate. Never disable TLS
// verification or send the credential over Vast's plain HTTP routing URL.
export function clipweaveWorkerRequest(url: string, body?: unknown): Promise<Record<string, unknown>> {
  const secret = process.env.CLIPWEAVE_WORKER_SECRET;
  const ca = process.env.CLIPWEAVE_WORKER_TLS_CERT?.replace(/\\n/g, "\n");
  if (!secret || secret.length < 32 || !ca) throw new Error("Weavemotion worker authentication is not configured.");
  const target = new URL(url);
  if (target.protocol !== "https:") throw new Error("Weavemotion workers require HTTPS.");
  const raw = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request(target, {
      method: raw === undefined ? "GET" : "POST", ca, servername: "clipweave-worker",
      rejectUnauthorized: true, timeout: 15000,
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json",
        ...(raw === undefined ? {} : { "Content-Length": Buffer.byteLength(raw) }) },
    }, response => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 1024 * 1024) req.destroy(new Error("Worker response too large."));
        else chunks.push(chunk);
      });
      response.on("error", reject);
      response.on("end", () => {
        if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
          let workerError: string | undefined;
          try { workerError = JSON.parse(Buffer.concat(chunks).toString()).error; } catch { /* No definitive rejection evidence. */ }
          reject(new ClipweaveWorkerRequestError(response.statusCode, workerError));
          return;
        }
        try { resolve(JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>); }
        catch { reject(new Error("Invalid worker response.")); }
      });
    });
    // Until the body is fully flushed to the socket the worker cannot hold a
    // complete request. A failure before that point is a definite non-delivery.
    let flushed = raw === undefined;
    req.on("timeout", () => req.destroy(Object.assign(
      flushed ? new Error("Weavemotion worker request timed out.")
        : new ClipweaveWorkerRequestError(undefined, undefined, true, "Weavemotion worker request timed out before the request was sent."),
      { code: "ETIMEDOUT" })));
    req.on("error", error => reject(flushed || error instanceof ClipweaveWorkerRequestError ? error
      : new ClipweaveWorkerRequestError(undefined, undefined, true, error.message)));
    req.end(raw, () => { flushed = true; });
  });
}
