// A failed full-story run keeps its error row. Once the clip it stopped on has
// been rendered and validated (for example by generating that clip again), the
// failure is history and must not keep showing as the current story state.
export function storyRunFailureResolved(
  run: { status: string; next_position: number } | null | undefined,
  clips: readonly { status: string }[] | undefined,
) {
  if (run?.status !== "failed" || !clips) return false;
  // next_position is the failed clip's 0-based position plus one.
  const failed = clips[run.next_position - 1];
  return failed?.status === "validated";
}
