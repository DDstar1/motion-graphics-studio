import "server-only";
import { adminClient } from "./admin.ts";
import { dedicatedGpuQuote, vastStartupLogs, type RenderProfile } from "./vast-render.ts";
import { GPU_RENTALS, reconcileGpuRental } from "./gpu-rentals.ts";
import { readVastOwnedInstances } from "./vast-model-volumes.ts";
import { workerStartupProgress } from "../startup-progress.ts";
import type { RenderProgress } from "../render-progress.ts";
import { ensureStarterCredit } from "./starter-credit.ts";
import { recentLaunchFailureMachines } from "./vast-managed-volume-worker.ts";

/** Preparation status must come from this rental, never the shared pool. */
export async function accountGpuStartupProgress(rentalId: string, previous: RenderProgress | null, previousInstance: unknown) {
  const workers = (await readVastOwnedInstances()).filter(worker =>
    String(worker.label ?? "").startsWith(`clipweave-rental:${rentalId}:`) &&
    !["stopped","exited","destroyed"].includes(String(worker.actual_status)));
  const worker = workers[0];
  if (!worker) return { instanceId: null, progress: null };
  const instanceId = Number(worker.id);
  const logs = await vastStartupLogs(instanceId, worker.actual_status === "loading");
  return { instanceId, progress: workerStartupProgress(logs, String(worker.actual_status),
    previousInstance === instanceId ? previous : null) };
}

/** Resolve only this owner's GPU, then atomically reserve funds and attach the clip. */
export async function ensureAccountGpuRental(ownerId: string, jobId: string, profile: RenderProfile, fast: boolean) {
  await ensureStarterCredit(ownerId);
  const db = adminClient();
  const readLive = () => db.from(GPU_RENTALS).select("id,status,current_job")
    .eq("owner_id", ownerId).in("status", ["active", "releasing"]).maybeSingle();
  let live = await readLive();
  if (live.error) throw live.error;
  if (live.data && !live.data.current_job) {
    await reconcileGpuRental(live.data.id);
    live = await readLive();
    if (live.error) throw live.error;
  }
  let choice;
  if (!live.data) {
    // Skip hosts whose GPU just failed to launch, or the same broken machine is rented again.
    choice = await dedicatedGpuQuote(profile, fast, await recentLaunchFailureMachines(profile));
    if (!choice) throw new Error("No GPU currently meets the generation requirements. Please try again shortly.");
  }
  const result = await db.rpc("comfyTR_ensure_account_gpu", {
    owner_uuid: ownerId, job_uuid: jobId, requested_profile: profile, requested_fast: fast,
    rental_choice: choice ?? null,
  });
  if (result.error) throw new Error(result.error.message);
  if (typeof result.data !== "string" || !result.data) throw new Error("Your GPU could not be assigned. Please retry.");
  return result.data;
}
