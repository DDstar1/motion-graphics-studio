/** Per-volume ceiling, independent of the account-wide storage budget. */
export const VAST_MODEL_VOLUME_MAX_MONTHLY_USD = 5;
export const VAST_MODEL_VOLUME_PRICE_HOURS = 744;
/** Per-volume ceiling for a 12 GB worker software (runtime) volume. */
export const VAST_RUNTIME_VOLUME_MAX_MONTHLY_USD = 3;
export function affordableVastRuntimeVolume(hourly: unknown): boolean {
  if (typeof hourly !== "number" && !(typeof hourly === "string" && hourly.trim())) return false;
  const value = Number(hourly);
  return Number.isFinite(value) && value >= 0 &&
    value * VAST_MODEL_VOLUME_PRICE_HOURS <= VAST_RUNTIME_VOLUME_MAX_MONTHLY_USD + 1e-9;
}
export const affordableVastStorage = (hourly: unknown, kind: "models" | "runtime" = "models") =>
  kind === "runtime" ? affordableVastRuntimeVolume(hourly) : affordableVastModelVolume(hourly);
export function affordableVastModelVolume(hourly: unknown): boolean {
  if (typeof hourly !== "number" && !(typeof hourly === "string" && hourly.trim())) return false;
  const value = Number(hourly);
  return Number.isFinite(value) && value >= 0 &&
    value * VAST_MODEL_VOLUME_PRICE_HOURS <= VAST_MODEL_VOLUME_MAX_MONTHLY_USD + 1e-9;
}
