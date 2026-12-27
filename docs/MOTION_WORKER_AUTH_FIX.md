# Motion worker authentication fix

## Incident

Project `474d25ee-00aa-4af3-9808-eabf0060618a`, version 1, was rejected before the worker accepted a job: HTTP 401. Inspection of the owned running Vast instance confirmed that its configured `MOTION_WORKER_API_KEY` differed from the current endpoint API key. The instance key passed a read-only authentication probe; the endpoint key did not. No secret values were logged or committed.

The old application treated public `/healthz` success as readiness and then submitted and polled using the endpoint key. An otherwise healthy existing worker could therefore be selected with the wrong credential.

## Changes

- Parse the specifically named worker key from the authenticated Vast inventory's `extra_env` field. Supported forms are environment-name/value pairs, a mapping, and JSON representations of those structures. No shell evaluation or secret-bearing diagnostic output is used.
- Add an authenticated `/readyz` route to the worker. Public `/healthz` remains a liveness check.
- Prove both the service identity and authentication before selecting a worker. Prefer the key configured on that owned instance; the endpoint key remains a compatibility fallback.
- Older deployed images without `/readyz` use a read-only missing-job probe. Only an authenticated `404 {"detail":"Job not found"}` qualifies; a generic 404, public health response, rejected credential or unrelated service does not.
- Use the proven credential for the subsequent job submission.
- Resolve the same owned instance and credential for job-status polling. A saved URL not present in the owned endpoint inventory is rejected. Polling never rents a replacement for an existing job.
- Authentication failure on an existing worker fails before a render is submitted and releases the allocation lease without renting or destroying an instance.

The new readiness route uses the existing worker authentication function. Authentication is not relaxed or bypassed.

## Deployment

Deploy the web image to enable instance-aware credential selection and polling. New worker images include `/readyz`; the legacy probe allows the web fix to work with the currently running older worker image too. Existing `VASTAI_API_KEY` and `VAST_MOTION_ENDPOINT_ID` configuration is retained; no new secret is required.

A historical failed version is not changed to completed merely because authentication has been fixed. Its saved source can be explicitly retried without regenerating narration, images, or code. Any successful recovery must be confirmed by the worker and the stored output before the database marks completion.

## Verification

- 20 TypeScript/Node tests cover environment parsing, authenticated readiness, endpoint-key changes, legacy compatibility, rejection without a replacement rental, and submission/polling with the proven instance key.
- Seven Python worker tests cover readiness authentication and the existing source archive validation rules.
- The production web build passes.
- A live read-only probe of the existing owned worker passed with the new authentication helper. This did not create a render job or rent a GPU.

Commands:

```bash
cd frontend
node --test tests/motion-worker-auth.test.mjs tests/motion-worker-allocation.test.mjs tests/motion-worker-submission-auth.test.mjs
npm run build
cd ../motion_graphics_worker
python -m unittest discover -s tests
```

## Live recovery

The historical HTTP-401 version was preserved. A new version 2 was submitted to the existing owned worker using the verified instance key and the checksum-validated saved source archive. It required no new narration, image or code generation, no new rental, and no additional application billing claim. The worker accepted the job and later reported completion. Its 15,128,995-byte MP4 was verified in the registered private R2 output path, and version 2 was marked completed with 100% progress. Version 1 remains as the historical failed attempt.

## Follow-up: stale submitting spinner

The original failed stream left `render_cache.pipeline_step = "render"` behind. Its catch handler called a lazy Supabase update builder without awaiting it, so the cleanup request did not execute. The recovered version was completed, but the persisted marker kept the studio showing Submitting render and disabling controls.

- The stream failure handler now awaits cleanup, reports cleanup errors, and scopes it to that specific pipeline start time so it cannot clear a newer attempt.
- State refresh reconciles pipeline markers with version creation times and job IDs. Submitted jobs show worker progress; completed/failed attempts release stale preparation markers. Older completed versions cannot clear a genuinely new preparation.
- Abandoned preparation without active jobs expires after ten minutes. Marker cleanup preserves cached assets and preferences.
- Cleanup is fenced by the observed marker/start time and project update timestamp. If another request changes the snapshot, the state endpoint rereads it instead of overwriting newer work. Large source caches are not embedded in a URL filter.
- The client clears stale local pipeline/detail state whenever the server no longer reports preparation, while retaining unrelated operation state and the active-version lock during real rendering.

The affected project's stale marker was cleared with a conditional update after confirming its completed version. No video, plan, reference, narration or output file was changed.

Validation adds seven focused pipeline/recovery checks and a 12-case desktop/mobile studio suite, including the transition from Submitting render to a completed version with enabled controls. The production build also passes.
