import "server-only";

export type AiCallContext = {
  distinctId?: string;
  sessionId: string;
  traceId: string;
};

// PostHog AI observability removed. These are kept as no-ops so callers
// compile without changes while AI tracing is handled separately.
export function aiCallOptions(_context: AiCallContext): Record<string, never> {
  return {};
}

export function captureAiShellSpans(
  _output: ReadonlyArray<unknown>,
  _context: AiCallContext,
): void {}

export async function flushAiObservability(): Promise<void> {}
