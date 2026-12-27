export type MotionInstance = { id: number; label: string; status: string; url: string | null; apiKey?: string };
export type MotionLease = {
  instance_id: number | null; rental_pending: boolean;
  save: (instanceId: number | null, pending: boolean) => Promise<void>;
  release: () => Promise<void>;
};
export class MotionRentalRejected extends Error {}
export type AllocationIO = {
  claim: () => Promise<MotionLease | null>;
  list: () => Promise<MotionInstance[]>;
  healthy: (instance: MotionInstance) => Promise<boolean>;
  rent: () => Promise<number>;
  destroy: (id: number) => Promise<void>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
};

/** All provider writes occur under a durable endpoint lease. */
export async function allocateMotionWorker(io: AllocationIO, label: string, timeout = 180_000): Promise<string> {
  const claimDeadline = io.now()+timeout;
  let lease: MotionLease | null = null;
  while (io.now()<claimDeadline && !lease) {
    lease = await io.claim();
    if (!lease) await io.sleep(1000);
  }
  if (!lease) throw new Error("A motion worker is being prepared. Please retry shortly.");
  let owned: number | null = null;
  try {
    const matches = (await io.list()).filter(x => x.label === label);
    for (const instance of matches) {
      if (instance.status === "running" && instance.url && await io.healthy(instance)) {
        await lease.save(instance.id, false);
        return instance.url;
      }
    }
    const existing = matches.find(x => x.id === lease!.instance_id)
      ?? matches.find(x => ["loading","creating","running"].includes(x.status));
    if (existing) {
      owned = existing.id === lease.instance_id ? existing.id : null;
      await lease.save(existing.id, false);
    } else {
      if (lease.rental_pending)
        throw new Error("A previous motion rental has an unconfirmed outcome. Reconcile it before renting again.");
      await lease.save(null, true); // Journal intent BEFORE the paid request.
      try { owned = await io.rent(); }
      catch (error) {
        if (error instanceof MotionRentalRejected) await lease.save(null, false);
        throw error;
      }
      await lease.save(owned, false);
    }
    const instanceId = existing?.id ?? owned!;
    const deadline = io.now()+timeout;
    while (io.now()<deadline) {
      await io.sleep(8000);
      const instance = (await io.list()).find(x => x.id === instanceId && x.label === label);
      // A newly created instance may take a poll to appear in inventory.
      if (!instance) continue;
      if (["exited","destroyed","stopped","error"].includes(instance.status))
        throw new Error("The motion render worker stopped during startup.");
      if (instance.status === "running" && instance.url && await io.healthy(instance)) return instance.url;
    }
    throw new Error("Motion render worker did not become reachable within 3 minutes.");
  } catch (error) {
    if (owned !== null) {
      try {
        await lease.save(owned, false); // Fence cleanup against an expired/reassigned lease.
        await io.destroy(owned);
        await lease.save(null, false);
      } catch {
        // Retain the recorded instance so a later request can reconcile it.
        throw new Error("Motion worker startup failed and rental cleanup could not be confirmed. Reconcile the recorded instance before retrying.");
      }
    }
    throw error;
  } finally { await lease.release(); }
}

export function motionRentalBody(label: string, key: string) {
  return { client_id: "me", image: "ghcr.io/ddstar1/motion-graphics-studio-worker:latest",
    disk: 5, label, onstart: "", runtype: "args", args: ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"],
    env: { MOTION_WORKER_API_KEY: key, "-p 8000:8000": "1" } };
}
