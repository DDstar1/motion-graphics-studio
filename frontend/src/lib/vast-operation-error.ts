import { CREDITS_EXHAUSTED_MESSAGE } from "./credit-support.ts";
export type VastOperationErrorDetails = {
  error_category: "provider_rejected" | "network" | "timeout" | "database" | "operation";
  provider_http_status?: number;
  provider_method?: string;
  provider_endpoint?: string;
  retry_after_seconds?: number;
  error_code?: string;
};

// Customers see one generic message; the admin tops up the GPU account.
export const VAST_FUNDING_ERROR = `${CREDITS_EXHAUSTED_MESSAGE} No render was started and nothing was charged.`;
export const VAST_GPU_FUNDING_ERROR = VAST_FUNDING_ERROR;

// Keep diagnostics separate from arbitrary exception messages/causes. In
// particular, transport errors can contain credential-bearing request URLs.
const diagnostics = new WeakMap<object, VastOperationErrorDetails>();
export function vastManagedFundingError() {
  const error = new Error(VAST_GPU_FUNDING_ERROR);
  diagnostics.set(error, { error_category: "operation", error_code: "INSUFFICIENT_GPU_CREDIT" });
  return error;
}

export function vastFundingFailureMessage(error: unknown): string | null {
  const code = safeVastOperationError(error).error_code;
  return code === "INSUFFICIENT_CREDIT" ? VAST_FUNDING_ERROR : code === "INSUFFICIENT_GPU_CREDIT" ? VAST_GPU_FUNDING_ERROR : null;
}
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const NETWORK_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET"]);
const TIMEOUT_CODES = new Set(["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : null;
}

function endpointPath(url: string) {
  try {
    const path = new URL(url).pathname;
    // Only known API paths and numeric instance/group IDs are retained. Never
    // keep arbitrary path segments from a routed or signed provider URL.
    if (/^\/api\/v[01]\/(?:instances(?:\/(?:command|request_logs))?|autojobs|endptjobs|bundles|workergroups)(?:\/[1-9]\d{0,19})?\/?$/.test(path) ||
        /^\/(?:route|session\/(?:create|end)|generate\/(?:async|sync))\/?$/.test(path)) return path;
  } catch { /* An invalid URL must not enter the operational log. */ }
  return "[redacted]";
}

function operation(url: string, method: string) {
  return { provider_method: METHODS.has(method.toUpperCase()) ? method.toUpperCase() : "UNKNOWN",
    provider_endpoint: endpointPath(url) };
}

export function boundedRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (value === null) return undefined;
  const header = value.trim();
  if (!header || header.length > 128) return undefined;
  let seconds: number;
  if (/^\d+$/.test(header)) seconds = Number(header);
  else {
    if (!/^[A-Za-z]{3},[ A-Za-z0-9:]+GMT$/.test(header)) return undefined;
    seconds = (Date.parse(header) - now) / 1000;
  }
  return Number.isFinite(seconds) ? Math.min(3600, Math.max(0, Math.ceil(seconds))) : undefined;
}

export function vastHttpRequestError(url: string, method: string, status: number, retryAfter: string | null, body?: unknown): Error {
  const payload = record(body);
  const message = payload?.msg ?? payload?.message ?? payload?.error;
  const funding = [400, 402, 403].includes(status) && typeof message === "string" &&
    /insufficient[\s_]+(?:credit|funds|balance)\b|not enough credit/i.test(message);
  const minimumFive = funding && typeof message === "string" && /minimum of 5(?:\.0+)? dollars/i.test(message);
  // Preserve the public error text used by existing provider callers.
  const error = new Error(funding ? minimumFive ? VAST_FUNDING_ERROR : VAST_GPU_FUNDING_ERROR : `Vast request failed (${status}).`);
  const retry = boundedRetryAfter(retryAfter);
  diagnostics.set(error, { error_category: "provider_rejected", ...operation(url, method),
    provider_http_status: status, ...(funding ? { error_code: minimumFive ? "INSUFFICIENT_CREDIT" : "INSUFFICIENT_GPU_CREDIT" } : {}),
    ...(retry === undefined ? {} : { retry_after_seconds: retry }) });
  return error;
}

export function annotateVastTransportError(error: unknown, url: string, method: string): unknown {
  const detail = record(error), cause = record(detail?.cause);
  const code = typeof detail?.code === "string" && NETWORK_CODES.has(detail.code) ? detail.code :
    typeof cause?.code === "string" && NETWORK_CODES.has(cause.code) ? cause.code : undefined;
  const timeout = ["TimeoutError", "AbortError"].includes(String(detail?.name)) || !!code && TIMEOUT_CODES.has(code);
  const annotated = detail ?? new Error("Vast request failed before receiving a response.");
  diagnostics.set(annotated, { error_category: timeout ? "timeout" : "network", ...operation(url, method),
    ...(code ? { error_code: code } : {}) });
  // Preserve existing error identity and transport behavior. Only the safe
  // projection below should be persisted in operational history.
  return annotated;
}

export function safeVastOperationError(error: unknown): VastOperationErrorDetails {
  const detail = record(error), known = detail && diagnostics.get(detail);
  if (known) return { ...known };
  if (typeof detail?.code === "string" && /^[0-9A-Z]{5}$/.test(detail.code))
    return { error_category: "database", error_code: detail.code };
  return { error_category: "operation" };
}
