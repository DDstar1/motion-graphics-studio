# Studio loading trace

The shell is included in server HTML on all four Studio routes and remains visible with JavaScript disabled. Mobile shell verification returned HTTP 200 and three usable navigation links (634 ms warm local sample).

Read-only database loader sampling measured summaries at 1.238 s and the 21-clip project at 1.374 s. This used service authentication and is not an end-to-end user benchmark.

A subsequent signed-in browser run passed both routes with zero browser errors. Studio took 13.022 s; the project took 20.429 s. Project responseEnd was 16.065 s, the editor module began loading at 17.710 s, and project detail requests took 1.078 s. Summary requests took 3.660 s on the list and 0.621 s on the project. Development Strict Mode repeated effects in this sample. These figures cannot establish production bottlenecks.

Run scripts/trace-studio-loading.mjs with SPEED_TEST_EMAIL and SPEED_TEST_PASSWORD supplied in the process environment. Set STUDIO_TEST_ORIGIN=https://www.clipweave.xyz for deployed production. The runner blocks generation, Director, personal voice and payment mutations; it does not start paid jobs. Reports contain timings only, not session credentials.

Inspect performance.getEntries() entries beginning with studio: in browser DevTools for the current page. Account-ready and project-list-visible are effect marks; project-data-ready records loaded data being committed to state, not a completed paint.

## Production trace

The signed-in trace against https://www.clipweave.xyz passed on 2026-10-10 with zero browser errors. The list became visible in 5.978 s and the project editor in 6.367 s. Project detail loading took 0.691 s; the module request began at 4.873 s on that navigation. These are end-to-end browser samples from the test computer, not a cloud-hosted runner, and do not isolate the remaining navigation/startup delay. The loading shell was present in both HTML responses. See studio-loading-trace-production-2026-10-10.json.
