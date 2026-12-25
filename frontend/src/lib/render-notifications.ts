import { progressView, STAGE_LABELS, RENDER_STAGES, type RenderProgress } from "./render-progress.ts";

export type NotifiableRender = { jobId?: string; status: string; progress?: RenderProgress | null; startedAt?: string };
export type RenderAlert = { key: string; tag: string; title: string; body: string; url: string };
export function renderAlert(project: { id: string; title: string }, clip: { title: string }, render: NotifiableRender): RenderAlert | null {
  if (!render.jobId || !["submitting", "queued", "running", "completed", "failed", "cancelled"].includes(render.status)) return null;
  let phase: string, label: string;
  if (render.status === "completed") { phase = "completed"; label = "Your clip is ready"; }
  else if (render.status === "failed") { phase = "failed"; label = "Render needs attention"; }
  else if (render.status === "cancelled") { phase = "cancelled"; label = "Render cancelled"; }
  else if (!render.progress || !RENDER_STAGES.includes(render.progress.stage)) {
    phase = render.status === "running" ? "sampling" : "waiting"; label = STAGE_LABELS[phase as "sampling" | "waiting"];
  } else {
    phase = render.progress.stage;
    label = STAGE_LABELS[render.progress.stage];
    if (render.progress.stage === "handoff") {
      phase += `:${render.progress.handoff_status ?? "connecting"}`;
      label = progressView(render.progress, render.startedAt ?? render.progress.started_at).label;
    }
  }
  return { key: `${render.jobId}:${phase}`, tag: `render:${render.jobId}`,
    title: `${label} · Weavemotion`, body: `${project.title} · ${clip.title}`.slice(0, 180),
    url: `/studio/projects/${encodeURIComponent(project.id)}?tab=clips` };
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;
type Runtime = { storage?: StorageLike; show: (alert: RenderAlert) => Promise<void | boolean>;
  withLock?: (name: string, task: () => Promise<boolean>) => Promise<boolean>; canShow?: () => boolean };
const memory = new Map<string, string[]>();
export const renderAlertSettingKey = (userId: string) => `weavemotion:render-alerts:${userId}`;
export async function deliverRenderAlert(userId: string, alert: RenderAlert, runtime: Runtime) {
  const key = `${renderAlertSettingKey(userId)}:seen`;
  const task = async () => {
    if (runtime.canShow && !runtime.canShow()) return false;
    let stored: string[] = [];
    try {
      const raw = runtime.storage?.getItem(key);
      const parsed = raw && raw.length < 32_000 ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) stored = parsed.filter(item => typeof item === "string").slice(-128);
    } catch { /* Private browsing can deny storage; session deduplication remains. */ }
    const seen = memory.get(key) ?? [];
    if (seen.includes(alert.key) || stored.includes(alert.key)) return false;
    if (await runtime.show(alert) === false) return false;
    const next = [...new Set([...stored, ...seen, alert.key])].slice(-128);
    memory.set(key, next);
    try { runtime.storage?.setItem(key, JSON.stringify(next)); } catch { /* Keep the session receipt. */ }
    return true;
  };
  return runtime.withLock ? runtime.withLock(key, task) : task();
}
