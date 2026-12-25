export function projectCacheNamespaces(owner: string, project: string, legacyNamespaces: string[],
  jobs: { cache_namespace?: unknown; runpod_job_id?: unknown }[], provider: "vast" | "runpod") {
  const prefix = `${owner}:${project}:`;
  const r2 = new Set<string>(), volume = new Set<string>();
  let hadLegacyJobs = false;
  for (const job of jobs) {
    const vast = String(job.runpod_job_id ?? "").startsWith("vast:");
    if (job.runpod_job_id && !vast) hadLegacyJobs = true;
    if (typeof job.cache_namespace !== "string" || !job.cache_namespace.startsWith(prefix)) continue;
    if (vast) r2.add(job.cache_namespace);
    else if (job.runpod_job_id) volume.add(job.cache_namespace);
  }
  if (provider === "runpod" || hadLegacyJobs) legacyNamespaces.forEach(namespace => volume.add(namespace));
  if (provider === "vast") legacyNamespaces.forEach(namespace => r2.add(namespace));
  return { r2: [...r2], volume: [...volume] };
}
