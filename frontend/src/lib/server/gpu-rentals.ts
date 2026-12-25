import "server-only";
import { adminClient } from "./admin";
import {
  readVastOwnedInstances,
  vastStorageRequest,
} from "./vast-model-volumes";

export const GPU_RENTALS = "comfyTR_gpu_rentals";

export async function attachGpuRental(
  ownerId: string,
  rentalId: string,
  jobId: string,
  story = false,
) {
  const db = adminClient();
  const owned = await db
    .from(GPU_RENTALS)
    .select("id")
    .eq("id", rentalId)
    .eq("owner_id", ownerId)
    .single();
  if (owned.error || !owned.data) throw new Error("Rental unavailable.");
  const tick = await db.rpc("comfyTR_tick_rental", { rental_uuid: rentalId });
  if (tick.error) throw new Error(tick.error.message);
  for (let attempt = 0; attempt < 8; attempt++) {
    const { error } = await db.rpc("comfyTR_attach_rental", {
      rental_uuid: rentalId,
      owner_uuid: ownerId,
      job_uuid: jobId,
      apply_to_story: story,
    });
    if (!error) return;
    if (error.message !== "QUEUE_SETTLING") throw new Error(error.message);
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error(
    "The shared GPU is checking this clip. Your place is saved. Try the upgrade again in a moment.",
  );
}

export async function reconcileGpuRental(id: string) {
  const db = adminClient();
  const { data, error } = await db.rpc("comfyTR_tick_rental", {
    rental_uuid: id,
  });
  if (error) throw new Error(error.message);
  if (data !== "releasing") return;
  // Dedicated workers use a rental-specific namespace, outside both shared
  // pools. Never issue a provider DELETE against a volume or an unverified ID.
  const prefix = `clipweave-rental:${id}:`;
  const rental = await db
    .from(GPU_RENTALS)
    .select("profile")
    .eq("id", id)
    .single();
  if (rental.error) throw rental.error;
  const locks = "comfyTR_vast_startup_watchdog";
  const token = crypto.randomUUID();
  const claim = await db
    .from(locks)
    .update({
      lease_token: token,
      lease_until: new Date(Date.now() + 120000).toISOString(),
    })
    .eq("profile", rental.data.profile)
    .lt("lease_until", new Date().toISOString())
    .select("state")
    .maybeSingle();
  if (claim.error) throw claim.error;
  if (!claim.data) return;
  try {
    const inventory = await readVastOwnedInstances();
    for (const worker of inventory.filter((row) =>
      String(row.label).startsWith(prefix),
    )) {
      const instanceId = Number(worker.id);
      if (!Number.isSafeInteger(instanceId) || instanceId <= 0)
        throw new Error("Invalid rental worker identity.");
      const { instances } = await vastStorageRequest(
        `instances/${instanceId}/`,
      );
      const detail = instances as Record<string, unknown> | null;
      if (
        !detail ||
        detail.label !== worker.label ||
        Number(detail.id) !== instanceId
      )
        throw new Error("Rental identity changed.");
      await vastStorageRequest(`instances/${instanceId}/`, "DELETE");
      return; // The next sweep confirms disappearance before closing the rental.
    }
    // An uncertain create acknowledgement must be reconciled before releasing
    // the account's rental slot. The instance label recovers identity on retry.
    const pending = claim.data.state?.["rental:" + id];
    if (
      pending?.attempted &&
      !pending.instanceId &&
      Date.now() - Number(pending.startedAt) < 120000
    )
      return;
    if (pending?.instanceId) {
      const detail = await vastStorageRequest(
        `instances/${Number(pending.instanceId)}/`,
      ).catch((error) => {
        if (
          error instanceof Error &&
          error.message === "Vast storage request failed (404)"
        )
          return { instances: null };
        throw error;
      });
      if (detail.instances) return;
    }
    const closed = await db
      .from(GPU_RENTALS)
      .update({ status: "closed" })
      .eq("id", id)
      .eq("status", "releasing");
    if (closed.error) throw closed.error;
  } finally {
    await db
      .from(locks)
      .update({ lease_token: null, lease_until: new Date(0).toISOString() })
      .eq("profile", rental.data.profile)
      .eq("lease_token", token);
  }
}

export async function maintainGpuRentals() {
  const db = adminClient();
  const active = await db
    .from(GPU_RENTALS)
    .select("id")
    .in("status", ["active", "releasing"]);
  if (active.error) throw active.error;
  for (const row of active.data ?? [])
    await reconcileGpuRental(row.id).catch((error) =>
      console.error("Rental cleanup deferred", row.id, error),
    );
}

// A funding pause remembers the customer's last confirmed rate. A later offer
// has to meet it before a background resume can spend their credit.
export async function resumeFundedStories() {
  const db = adminClient();
  const paused = await db
    .from("comfyTR_story_runs")
    .select("id,owner_id,project_id,gpu_rental_id,error_message")
    .eq("status", "paused_funds")
    .order("updated_at", { ascending: true })
    .limit(50);
  if (paused.error) throw paused.error;
  for (const run of paused.data ?? []) {
    if (
      !run.gpu_rental_id ||
      run.error_message === "Story spending limit reached."
    )
      continue;
    const previous = await db
      .from(GPU_RENTALS)
      .select("profile,fast,hourly_cents")
      .eq("id", run.gpu_rental_id)
      .eq("owner_id", run.owner_id)
      .maybeSingle();
    const wallet = await db
      .from("comfyTR_wallets")
      .select("balance_cents")
      .eq("owner_id", run.owner_id)
      .maybeSingle();
    if (
      !previous.data ||
      Number(wallet.data?.balance_cents ?? 0) <
        Math.ceil(previous.data.hourly_cents)
    )
      continue;
    const latest = await db
      .from("comfyTR_story_runs")
      .select("id")
      .eq("project_id", run.project_id)
      .order("created_at", { ascending: false })
      .limit(1)
      .single();
    if (latest.data?.id !== run.id) continue;
    const active = await db
      .from(GPU_RENTALS)
      .select("id")
      .eq("owner_id", run.owner_id)
      .in("status", ["active", "releasing"])
      .maybeSingle();
    if (active.error || active.data) continue;
    const { dedicatedGpuQuote } = await import("./vast-render");
    const { recentLaunchFailureMachines } = await import("./vast-managed-volume-worker");
    const choice = await dedicatedGpuQuote(
      previous.data.profile,
      previous.data.fast,
      await recentLaunchFailureMachines(previous.data.profile),
    );
    if (
      !choice ||
      Number((Number(choice.offer.dph_total) * 100).toFixed(8)) >
        previous.data.hourly_cents
    )
      continue;
    const quoted = await db
      .from(GPU_RENTALS)
      .insert({
        owner_id: run.owner_id,
        profile: previous.data.profile,
        fast: previous.data.fast,
        hourly_cents: Number((Number(choice.offer.dph_total) * 100).toFixed(8)),
        choice,
      })
      .select("id")
      .single();
    if (quoted.error) throw quoted.error;
    const won = await db
      .from("comfyTR_story_runs")
      .update({
        status: "running",
        gpu_rental_id: quoted.data.id,
        error_message: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", run.id)
      .eq("status", "paused_funds")
      .select("id")
      .maybeSingle();
    if (won.data)
      await (
        await import("./story-runner")
      ).driveStoryRun(run.owner_id, run.project_id);
  }
}
