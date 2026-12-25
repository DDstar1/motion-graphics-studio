// Decides which queued render gets the next free worker.
//
// Renders are grouped by project so a worker finishes the clips of one project
// before moving to the next, instead of alternating between projects:
//   1. the project the worker is already on (the most recently assigned render),
//   2. that same user's other projects, oldest first,
//   3. other users' projects, oldest first.
// Fairness: another user's project that has waited RENDER_QUEUE_FAIRNESS_MS
// jumps ahead, so one large project cannot hold the worker indefinitely.

export const RENDER_QUEUE_FAIRNESS_MS = 90 * 60 * 1000;

export type QueuedRender = {
  id: string;
  ownerId: string;
  projectId: string;
  createdAt: string;
  /** The clip's position in its project; renders without one follow, by submission time. */
  clipPosition?: number | null;
};

export type ActiveRender = { ownerId: string; projectId: string } | null;

export function orderRenderQueue(queued: readonly QueuedRender[], active: ActiveRender, now = Date.now()) {
  const projects = new Map<string, QueuedRender[]>();
  for (const job of queued) projects.set(job.projectId, [...(projects.get(job.projectId) ?? []), job]);
  const time = (value: string) => Date.parse(value) || 0;
  const position = (job: QueuedRender) => Number.isFinite(job.clipPosition) ? Number(job.clipPosition) : Number.POSITIVE_INFINITY;
  const groups = [...projects.entries()].map(([projectId, jobs]) => {
    const sorted = [...jobs].sort((a, b) => position(a) - position(b) || time(a.createdAt) - time(b.createdAt) || a.id.localeCompare(b.id));
    const ownerId = sorted[0].ownerId;
    const oldest = Math.min(...jobs.map(job => time(job.createdAt)));
    const starving = Boolean(active) && ownerId !== active!.ownerId && now - oldest >= RENDER_QUEUE_FAIRNESS_MS;
    const tier = starving ? 0 : projectId === active?.projectId ? 1 : ownerId === active?.ownerId ? 2 : 3;
    return { projectId, sorted, oldest, tier };
  });
  groups.sort((a, b) => a.tier - b.tier || a.oldest - b.oldest || a.projectId.localeCompare(b.projectId));
  return groups.flatMap(group => group.sorted.map(job => job.id));
}
