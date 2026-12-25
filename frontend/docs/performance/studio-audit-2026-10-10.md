# Studio performance audit — 10 October 2026

## Scope and method

Audited opening project `8c61f0f1-60fa-42c1-876e-87ab4259408c` and switching its clips on localhost. This is the Next.js development server (`next dev --webpack`), not a production performance baseline. No application code, prompts, clips or render jobs were changed.

Signed into the authorized account in the in-app browser. Separately invoked the actual `loadAccountProject` and `loadProjectSummaries` functions with that account through the normal Supabase publishable client. Timed requests without recording tokens, query strings, signed URLs or response content. This measures loader work, not browser paint, hydration or Core Web Vitals. The browser's read-only evaluation surface does not expose the Performance API.

## Measurements

The project contained 21 clips and 21 saved prompt-history entries. Its loader made three initial parallel database requests, then an asset request, then a history request, then six sequential video URL signing requests.

| Measurement | Result |
| --- | --- |
| Project loader, run 1 | 9,176 ms |
| Project loader, run 2 | 32,696 ms |
| Project loader, run 3 | 3,967 ms |
| Project loader median | 9,176 ms |
| Summary loader, one run, 12 projects | 798 ms |
| Clip 1 → 2: automation click through visible heading | 1,978 ms |
| Clip 2 → 3: automation click through visible heading | 1,221 ms |

Clip timings include automation transport and locator checks; they are not pure React rendering times. One additional attempted switch failed at the browser automation layer and was excluded. The successful first switch snapshot showed both outgoing and incoming editors during the transition.

Initial browser opening remained at “Loading project” over multiple observations, with browser inspection timeouts. After a deliberate reload, the project was visible when checked 45.5 seconds later. That is an observation interval, not an exact loading time. The cause of that initial stuck state remains unproven.

### Project request breakdown

| Stage | Run 1 | Run 2 | Run 3 |
| --- | --- | --- | --- |
| Slowest initial parallel DB response | 768 ms | 1,563 ms | 1,395 ms |
| Asset response | 292 ms | 217 ms | 328 ms |
| Prompt history response | 541 ms | 256 ms | 356 ms |
| Sum of six sequential signing responses | 7,381 ms | 30,552 ms | 1,752 ms |

Response timing ends when fetch returns response headers; total loader time also includes response decoding and application work. Two signing responses in run 2 took 13,012 ms and 14,917 ms. All recorded requests returned HTTP 200. This demonstrates that signing dominates slow project-loader runs; it does not establish why those individual server requests were slow.

## Prioritized findings

1. **Video signing blocks the whole project.** `src/lib/project-store.ts:122` awaits signing inside a clip loop. Each R2 request also authenticates and checks ownership in `/api/videos/sign`. Render the project using durable video storage/asset identity first; resolve playback URLs for the selected clip on demand, or batch authorized signing with bounded concurrency. Preserve ownership checks and existing generation eligibility semantics, some of which currently depend on `videoUrl`.
2. **Database requests have avoidable serial stages.** Assets can load alongside the initial project/clip/reference requests. History depends on clip IDs but not on asset loading. Consider fetching history only when needed rather than blocking first display on every saved version. Preserve prompt history and continuity behavior.
3. **Summary display waits for showcase setup and cover signing.** The summary effect awaits `/api/showcase/seed` before loading summaries. The summary loader waits for all cover URLs. These are confirmed dependencies, but showcase duration was not measured. Existing projects should display independently of optional setup and preview media.
4. **Clip switching includes a configured 460 ms animation and editor remount.** `selectClip` changes local state; it does not itself reload the project. `ClipEditor` is keyed by clip ID/revision, and the workspace rebuilds derived lists during renders. Profile production React work before introducing memoization or removing the animation. Do not describe this as a per-switch database reload.
5. **Reference-library loading does extra work on project navigation.** Its effect depends on the selected project ID, while the query loads the account library. Platform voice names may also be requested before image URLs resolve. Reuse account-level data across project switches and defer nonessential voice enrichment; respect invalidation after uploads or edits.
6. **Loading needs a bounded failure/retry path.** The observed prolonged loading state warrants request tracing and explicit timeout handling. A pending request can leave loading indefinitely because errors appear only after rejection. Verify the actual cause before changing authentication or polling behavior.

## Recommended first implementation

Remove video signing from the project display's critical path, parallelize independent asset loading, and preserve render/readiness decisions using durable media identity. This targets the largest measured delay. Next make summaries independent of seeding/preview signing and cache account library data.

## Verification still needed

- Repeat authenticated opening and switching on a production build/deployment; development compilation and local resource contention can inflate these results.
- Capture browser network timings, transferred bytes, LCP, long tasks and React commits with a profiling surface that exposes those metrics.
- Trace the initial browser stuck-loading state, including signing and showcase requests.
- Benchmark after changes using the same project and distinguish editor visibility from video first-frame readiness.

No performance fix or production speedup is claimed by this audit.
