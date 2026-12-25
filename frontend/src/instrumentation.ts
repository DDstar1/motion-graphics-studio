export async function register() {
  // Vast assigned new IDs when the two Weavemotion endpoints were recreated.
  // Resolve legacy deployment settings before dispatch and recovery build worker labels.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    for (const key of ["VAST_TOOLS_ENDPOINT_ID", "VAST_DESCRIBE_ENDPOINT_ID", "VAST_VIDEO_ENHANCE_ENDPOINT_ID"]) {
      if (process.env[key] === "40231") process.env[key] = "48852";
    }
    for (const key of ["VAST_INT8_ENDPOINT_ID", "VAST_ENDPOINT_ID"]) {
      if (process.env[key] === "38350") process.env[key] = "48853";
    }
  }

  // Keep Node-only imports inside a positive NEXT_RUNTIME check so the bundler
  // removes them from the edge build (an early return is not removed).
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV === "development") {
    // The local server recovers jobs even when no browser is open. Production uses the cron route.
    const [{ recoverDirectorJobs }, { recoverPlanningJobs }, { recoverDirectorBatches }, { recoverDialogueJobs }] = await Promise.all([
      import("./lib/server/director-jobs"),
      import("./lib/server/planning-jobs"),
      import("./lib/server/director-batches"),
      import("./lib/server/dialogue-jobs"),
    ]);
    let recovering = false;
    const recover = async () => {
      if (recovering) return;
      recovering = true;
      try {
        await Promise.all([recoverDirectorJobs(), recoverPlanningJobs(), recoverDirectorBatches(), recoverDialogueJobs()]);
      } catch {
        console.error("Local Director or planning-job recovery deferred");
      }
      finally { recovering = false; }
    };
    void recover();
    setInterval(() => void recover(), 30_000).unref();
  }
}
