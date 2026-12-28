export type PipelineVersion = { status: string; created_at: string; worker_job_id: string | null };
const active = (version: PipelineVersion) => ["queued", "rendering"].includes(version.status);
const terminal = (version: PipelineVersion) => ["completed", "failed"].includes(version.status);

/** Retain fresh preparation, but never leave a delivered or finished attempt stuck in submission. */
export function motionPipelineState(cache: Record<string, unknown> | null, versions: PipelineVersion[], now = Date.now()) {
  const step = typeof cache?.pipeline_step === "string" ? cache.pipeline_step : null;
  if (!step) return { step: null, clear: false };
  const started = Date.parse(String(cache?.pipeline_started_at ?? ""));
  const relevant = versions.filter(version => !Number.isFinite(started) || Date.parse(version.created_at) >= started);
  const delivered = relevant.some(version => active(version) && Boolean(version.worker_job_id));
  const finished = relevant.some(terminal) && !relevant.some(active);
  const abandoned = !versions.some(active) && (!Number.isFinite(started) || now - started >= 10 * 60_000);
  const clear = delivered || finished || abandoned;
  return { step: clear ? null : step, clear };
}
export function withoutPipelineMarkers(cache: Record<string, unknown>) {
  const result = { ...cache };
  delete result.pipeline_step;
  delete result.pipeline_started_at;
  delete result.pipeline_error;
  delete result.pipeline_failed_step;
  delete result.pipeline_failed_at;
  return result;
}

/** An expired pre-submission attempt must leave a visible outcome, not silently disappear. */
export function interruptedMotionPipeline(cache: Record<string, unknown> | null, versions: PipelineVersion[], now = Date.now()): string | null {
  if (!motionPipelineState(cache, versions, now).clear) return null;
  const started = Date.parse(String(cache?.pipeline_started_at ?? ""));
  const hasOutcome = versions.some(version => (!Number.isFinite(started) || Date.parse(version.created_at) >= started)
    && (active(version) || terminal(version)));
  return hasOutcome ? null : "Video preparation was interrupted before a render job was saved. Please try again.";
}
