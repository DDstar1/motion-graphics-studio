// Local browser User Timing entries only; no account IDs, prompts or telemetry.
let sequence = 0;
export async function traceStudioRequest<T>(stage: string, request: PromiseLike<T>): Promise<T> {
  const browser = typeof window !== "undefined";
  const start = `studio:${stage}:start:${++sequence}`;
  if (browser) performance.mark(start);
  try { return await request; }
  finally {
    if (browser) {
      performance.measure(`studio:${stage}`, start);
      performance.clearMarks(start);
    }
  }
}
export function markStudioReady(stage: string) {
  if (typeof window !== "undefined") performance.mark(`studio:${stage}`);
}
