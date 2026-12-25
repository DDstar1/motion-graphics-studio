type Timing = {
  runtime_ms?: number | null;
  completed_at?: string | null;
  progress?: { started_at?: string } | null;
};

// Use worker time, excluding time spent waiting for a machine or a turn.
export function medianRenderSeconds(history: Timing[]) {
  const times = history.map(row => {
    const measured = Date.parse(row.completed_at ?? "") - Date.parse(row.progress?.started_at ?? "");
    return (measured > 0 ? measured : Number(row.runtime_ms)) / 1000;
  }).filter(t => Number.isFinite(t) && t > 0).sort((a, b) => a - b);
  if (!times.length) return null;
  return (times[Math.floor((times.length - 1) / 2)] + times[Math.floor(times.length / 2)]) / 2;
}

export function queueTiming(ahead: number, median: number, activeStart: string | undefined, now = Date.now()) {
  const start = Date.parse(activeStart ?? "");
  const afterSetup = !Number.isFinite(start);
  const elapsed = afterSetup ? 0 : Math.max(0, (now - start) / 1000);
  // An overrunning clip has no predictable end: never promise an immediate
  // start, but still count the clips queued behind it, and say it is overrunning
  // so the page shows a steady message instead of switching estimates.
  const overrun = elapsed >= median;
  const seconds = overrun ? (ahead > 1 ? Math.ceil(median * (ahead - 1)) : null) : Math.ceil(median * ahead - elapsed);
  return { seconds, afterSetup, overrun };
}
