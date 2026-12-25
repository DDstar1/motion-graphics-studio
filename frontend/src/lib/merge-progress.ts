/** The server's processor percentage, or null when it has not reported one. */
export function mergeProgressPercent(output: { processing?: { percent?: unknown } }) {
  const value = output.processing?.percent;
  return typeof value === "number" && Number.isFinite(value) ? Math.min(99, Math.max(0, Math.round(value))) : null;
}
