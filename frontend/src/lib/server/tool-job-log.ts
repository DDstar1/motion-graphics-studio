import "server-only";

import { debugLog, type DebugLevel } from "./debug-log.ts";

export { DEBUG_LOG_TABLE, debugLogSink } from "./debug-log.ts";

/** Diagnostic log for the describe/enhance tool-job flow (source "tool-dispatch"). */
export function toolLog(event: string, fields: Record<string, unknown> = {}, level: DebugLevel = "info") {
  debugLog("tool-dispatch", event, fields, level);
}
