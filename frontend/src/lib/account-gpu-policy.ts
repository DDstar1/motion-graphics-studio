/** Preserve shared-queue support for an explicit operator rollback only. */
export function accountGpuGenerationEnabled() {
  return process.env.CLIPWEAVE_SHARED_GPU_QUEUE !== "true";
}
