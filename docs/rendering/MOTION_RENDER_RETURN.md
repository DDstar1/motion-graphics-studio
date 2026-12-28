# Render preparation surviving navigation

## Incident

For project `4b722715-b247-4270-8641-82a3988544ca`, a read-only database inspection found the saved plan but no video version or worker job, `current_revision: 0`, and no pipeline marker or cached source. The reported generation trace finished at 11:30:02 UTC; the project's stored update was 11:30:03.393 UTC. This narrows the interruption to the handoff after source generation and before a version was recorded. It does not establish the exact network error.

The previous implementation had three failure paths:

- Preparation and worker submission ran inside the streamed response. Sending the next progress event could throw after a client disconnected, entering the general error handler before submission.
- `persistStep("render")` replaced the full source/media cache with progress-only metadata. The error handler then replaced the cache with preferences, discarding the failure and prepared assets.
- The client used a one-shot polling timer. One failed status request caused no state update to re-arm it, leaving polling stopped.

## New behavior

The POST handler authenticates and validates the request, atomically claims the project using its `updated_at` snapshot, and applies the existing billing policy only after winning that claim. A second simultaneous start cannot consume another free claim for the same attempt.

It saves the initial pipeline marker and returns a short HTTP 202 NDJSON acknowledgement. Expensive work runs through Next.js `after()`, independently of the response body's reader. The response shape remains readable by existing clients. Progress is restored through the state endpoint instead of a long-lived browser stream.

The server saves finished image/video/audio stages and the completed Remotion source in `render_cache`. Moving to worker submission merges progress into those assets. All subsequent saves are conditional on the attempt's start marker, so an older task cannot overwrite a newer attempt. Successful completion clears only pipeline metadata. If state polling already acknowledged the worker and cleared the marker, the background completion does not overwrite that snapshot or report a false failure.

A preparation/submission error saves a short sanitized `pipeline_error`, failed step and time alongside the assets. The state endpoint returns the error; the UI shows it after reload and keeps the plan available. Expired preparation without an accounting render version also leaves a visible interruption message. A matching complete source/media cache is reused on retry rather than buying images, audio and source generation again. This does not change the platform's render billing policy.

The client uses a non-overlapping recurring poll, so temporary status failures are retried. Prepared projects, voice uploads, voice presets and active-job form locks are unchanged.

## Boundaries and deployment

`after()` uses Next.js's supported post-response lifecycle and is bounded by this route's existing 540-second maximum and the deployment platform's limits. It is not an indefinite durable job queue and does not survive a server crash automatically. A hard timeout is surfaced by stale-attempt recovery on the next state read; no automatic paid resubmission is performed.

No database migration is needed. No existing project rows were edited and no paid render was restarted for this incident. Source already erased by the old cleanup cannot be reconstructed from the current project cache; the six-scene plan remains available for a new attempt after deployment.

## Verification

Production Next build, targeted ESLint, **23 targeted Node tests** and **28 desktop/mobile browser tests** passed for this change.

- Unit/integration fixtures exercise the actual POST handler with a mocked Next `after()` scheduler and services: early acknowledgement, cancelling the response/aborting the request, continued worker submission, saved failure and source reuse, concurrent starts/billing, and newer-attempt protection.
- Pipeline tests cover stale preparation leaving a visible outcome, terminal/active versions, and metadata cleanup without asset loss.
- Browser tests cover leaving/returning during preparation, restoring worker progress, failure persistence across reload and polling recovery after a temporary 503. Provider/API calls are mocked; these tests do not purchase rendering or prove a live deployment.
