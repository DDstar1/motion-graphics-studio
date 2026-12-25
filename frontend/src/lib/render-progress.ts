// Worker-reported render stages, in the order a render moves through them.
export const RENDER_STAGES = ["image", "runtime", "downloading", "booting", "handoff", "starting", "loading", "sampling", "finishing", "saving"] as const;
export type RenderStage = (typeof RENDER_STAGES)[number];

export type RenderProgress = {
  queue_ahead?: number;
  queue_wait_seconds?: number;
  queue_after_setup?: boolean;
  /** The clip ahead is taking longer than usual. */
  queue_overrun?: boolean;
  stage: RenderStage;
  step?: number;
  total?: number;
  updated_at: string;
  started_at: string;
  sampling_started_at?: string;
  percent?: number;
  model_index?: number;
  model_total?: number;
  models_completed?: number;
  model_eta_seconds?: number;
  image_layer?: string;
  runtime_phase?: "downloading" | "extracting" | "cached" | "ready";
  // When this stage first reported a percentage, and that percentage; the
  // download rate since then drives the "time left" estimate.
  percent_started_at?: string;
  start_percent?: number;
  stale?: boolean;
  // An opaque digest of startup evidence, never raw provider logs or URLs.
  startup_evidence?: string;
  handoff_status?: "connection_retry" | "configuration_error" | "storage_error" | "storage_budget" | "launch_error" | "busy" | "unresponsive" | "recovering" | "recovery_exhausted" | "no_gpu";
};

export const STAGE_LABELS: Record<RenderStage | "waiting", string> = {
  waiting: "Looking for a GPU",
  image: "Preparing worker image",
  runtime: "Preparing worker software",
  downloading: "Preparing models",
  booting: "Starting GPU worker",
  handoff: "Connecting to GPU",
  starting: "Starting render",
  loading: "Loading models",
  sampling: "Rendering",
  finishing: "Finishing video",
  saving: "Saving",
};

export type ProgressView = {
  label: string;
  percentLabel?: string;
  queueEstimate?: string;
  preparing?: boolean;
  percent: number | null;
  elapsedSeconds: number;
  remainingSeconds: number | null;
};

// Percentages describe measured work within the current stage, not an
// estimate of whole-job completion. Stages without measurements stay indeterminate.
// A running job without progress comes from a worker that does not report it.
export function progressView(
  progress: RenderProgress | null | undefined, submittedAt: string, now = Date.now(), status?: string,
): ProgressView {
  const elapsedSeconds = Math.max(0, Math.floor((now - Date.parse(submittedAt)) / 1000));
  if (!progress) return {
    label: status === "running" ? STAGE_LABELS.sampling : STAGE_LABELS.waiting,
    percent: null, elapsedSeconds, remainingSeconds: null,
  };
  if (typeof progress.queue_ahead === "number" && progress.queue_ahead > 0) {
    const ahead = progress.queue_ahead;
    const age = progress.queue_after_setup ? 0 : Math.max(0, (now - Date.parse(progress.updated_at)) / 1000 || 0);
    const seconds = Math.ceil((progress.queue_wait_seconds ?? 0) - age);
    // Once an estimate has run out, or the clip ahead is overrunning, say so
    // steadily rather than switching back to "Estimating…" between updates.
    const queueEstimate = seconds > 0 && Number.isFinite(seconds)
      ? progress.queue_after_setup ? `About ${Math.ceil(seconds / 60)} min after GPU setup` : `In about ${formatRenderedDuration(seconds)}`
      : progress.queue_overrun || typeof progress.queue_wait_seconds === "number" ? "Any minute now" : "Estimating…";
    return { label: `${ahead} clip${ahead === 1 ? "" : "s"} generating before yours`,
      queueEstimate, percent: null, elapsedSeconds, remainingSeconds: null };
  }
  if(progress.queue_ahead===0 && progress.handoff_status==="no_gpu"){
    return {label:"You’re next · Waiting for an available GPU",percent:null,elapsedSeconds,remainingSeconds:null};
  }
  if (progress.stage === "handoff") {
    const label = progress.handoff_status === "connection_retry" ? "Connecting back to GPU"
      : progress.handoff_status === "configuration_error" ? "GPU connection configuration needs attention"
      : progress.handoff_status === "storage_error" ? "Model volume attachment unconfirmed · GPU start blocked"
      : progress.handoff_status === "storage_budget" ? "Storage budget is blocking GPU allocation"
      : progress.handoff_status === "launch_error" ? "Trying another GPU"
      : progress.handoff_status === "busy" ? "Waiting for the GPU to finish its current job"
      : progress.handoff_status === "unresponsive" ? "Checking GPU readiness"
      : progress.handoff_status === "recovering" ? "Preparing a GPU again"
      : progress.handoff_status === "recovery_exhausted" ? "GPU recovery limit reached · please retry later"
      : progress.handoff_status === "no_gpu" ? "Waiting for an available GPU"
      : STAGE_LABELS.handoff;
    return { label, percent: null, elapsedSeconds, remainingSeconds: null };
  }
  if (progress.stage === "downloading") {
    const age = Math.max(0, (now - Date.parse(progress.updated_at)) / 1000);
    const remaining = Math.ceil((progress.model_eta_seconds ?? 0) - age);
    const ready = progress.model_total && progress.models_completed === progress.model_total;
    // Show how many of this worker's models are ready, e.g. "Preparing models 3/7".
    const total = Number.isInteger(progress.model_total) && progress.model_total! > 0 ? progress.model_total! : null;
    const done = total === null ? 0 : Math.min(total, Math.max(0, progress.models_completed ?? 0));
    const label = total === null ? STAGE_LABELS.downloading : `${STAGE_LABELS.downloading} ${done}/${total}`;
    return { label, preparing: true, percent: null, elapsedSeconds,
      remainingSeconds: !ready && !progress.stale && age < 180 && remaining > 0 ? remaining : null };
  }
  if (["image", "runtime", "booting"].includes(progress.stage)) {
    const measurable = (progress.stage === "image" && !progress.image_layer)
      || (progress.stage === "runtime" && progress.runtime_phase === "downloading");
    const percent = measurable && !progress.stale && Number.isFinite(progress.percent)
      && progress.percent! >= 0 && progress.percent! <= 100 ? progress.percent! : null;
    return { label: STAGE_LABELS[progress.stage], preparing: true, percentLabel: "Progress", percent, elapsedSeconds,
      remainingSeconds: percent !== null ? downloadSecondsLeft(progress, percent, now) : null };
  }
  const label = progress.stage === "sampling" && progress.total
    ? `${STAGE_LABELS.sampling} · step ${progress.step ?? 0} of ${progress.total}`
    : STAGE_LABELS[progress.stage];
  let percent: number | null = null;
  let remainingSeconds: number | null = null;
  if (progress.stage === "sampling" && !progress.stale && Number.isInteger(progress.total) && progress.total! > 0
    && Number.isInteger(progress.step) && progress.step! >= 0 && progress.step! <= progress.total!) {
    const step = progress.step!, total = progress.total!;
    percent = Math.floor((100 * step) / total);
    const samplingStart = Date.parse(progress.sampling_started_at ?? progress.updated_at);
    const stepAt = Date.parse(progress.updated_at);
    if (step > 1) {
      // The first reported step includes warm-up, so time the steps after it.
      const perStep = (stepAt - samplingStart) / 1000 / (step - 1);
      const sinceStep = Math.max(0, (now - stepAt) / 1000);
      const estimate = perStep * (total - step) - sinceStep;
      // An overdue estimate does not mean the worker has finished. Decoding
      // and delivery are separate stages with no measured duration yet.
      if (Number.isFinite(estimate) && perStep > 0 && estimate > 0)
        remainingSeconds = Math.ceil(estimate);
    }
  }
  return { label, percentLabel: progress.stage === "sampling" ? "Sampling" : undefined,
    percent, elapsedSeconds, remainingSeconds };
}

/**
 * Seconds left at the average rate since the stage's first percentage. Needs
 * at least 2 points over 20 s so a burst of cached layers is not extrapolated.
 */
export function downloadSecondsLeft(progress: RenderProgress, percent: number, now = Date.now()): number | null {
  if (percent >= 100 || progress.start_percent === undefined || !progress.percent_started_at) return null;
  const gained = percent - progress.start_percent;
  const seconds = (Date.parse(progress.updated_at) - Date.parse(progress.percent_started_at)) / 1000;
  if (!Number.isFinite(seconds) || gained < 2 || seconds < 20) return null;
  const estimate = (100 - percent) / (gained / seconds) - Math.max(0, (now - Date.parse(progress.updated_at)) / 1000);
  return Number.isFinite(estimate) && estimate > 0 ? Math.ceil(estimate) : null;
}

export function formatDuration(seconds: number) {
  const whole = Math.max(0, Math.round(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = String(whole % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${secs}` : `${minutes}:${secs}`;
}

export function formatRenderedDuration(seconds: number) {
  const whole = Math.max(0, Math.round(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const parts: string[] = [];
  if (hours) parts.push(`${hours} ${hours === 1 ? "hr" : "hrs"}`);
  if (minutes || hours) parts.push(`${minutes}${minutes === 1 ? "min" : "mins"}`);
  parts.push(`${secs}s`);
  return parts.join(" ");
}
