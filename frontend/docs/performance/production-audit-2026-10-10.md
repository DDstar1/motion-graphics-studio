# Production speed audit — 10 October 2026

Tested https://www.clipweave.xyz after the public-media/reference-cache release (`da477cf`). Three sequential HTTP samples per route; API samples authenticated as the authorized owner. Times include network travel and full response reading from this machine. HTML timings are shell response times, not full hydration, LCP or time to usable account data.

| Route | Median total | Range | Status |
| --- | --- | --- | --- |
| / | 822 ms | 716–4746 ms | 200 |
| /studio | 226 ms | 122–650 ms | 200 |
| Project detail | 403 ms | 386–727 ms | 200 |
| /studio/library | 375 ms | 177–676 ms | 200 |
| /studio/voices | 399 ms | 131–624 ms | 200 |
| /admin | 132 ms | 116–608 ms | 200 |
| /admin/voices | 343 ms | 134–742 ms | 200 |
| /referrals | 432 ms | 383–451 ms | 200 |
| /contact | 134 ms | 108–863 ms | 200 |
| /privacy | 163 ms | 145–878 ms | 200 |
| /api/wallet | 1338 ms | 776–1619 ms | 200 |
| /api/platform-voices | 554 ms | 525–829 ms | 200 |
| /api/admin/voices | 849 ms | 798–1058 ms | 200 |
| /api/admin/analytics?days=30 | 2862 ms | 2539–3297 ms | 200 |
| /api/admin/payment-mode | 556 ms | 531–574 ms | 200 |

## Interactive verification

Signed into production and opened the 21-clip project. The project became usable, but an initial automation heading wait expired before a later snapshot found it; no exact end-to-end opening time is claimed. Switching clip 1 to clip 2 and collecting its visible snapshot took 646 ms including automation overhead. Seven video elements had public R2 sources without signing queries, readyState 4, valid dimensions and no media error. Navigating to the reference library showed all 43 account references without a visible loading screen. Network call count across that navigation was not measured.

## Ranked remaining bottlenecks

1. **Admin analytics: 2.54–3.30 seconds, ~188 KB response.** Six independent datasets are fetched sequentially after the reset-date query, then pricing is fetched. Parallelize independent requests and move summaries/pagination into the database as history grows. The local analytics route also has unrelated uncommitted balance changes; these were excluded from release.
2. **Initial project data still has sequential stages.** Local real-loader samples were 1.59–3.03 seconds after signing removal; asset loading and full history are still serial. Load assets in parallel, defer history until needed. These are local database-loader samples, not measured production browser opening times.
3. **Project summaries still wait for showcase seeding.** The studio awaits the seed request before summary queries. Move example preparation out of the critical path. Seed POST was not directly benchmarked because it can create data.
4. **Wallet: 0.78–1.62 seconds for a 55-byte response.** Trace authentication/database latency and avoid repeated calls when neither user nor balance changed; retain refresh after billing actions.
5. **Voices: platform catalog 0.53–0.83 seconds; admin voice list 0.80–1.06 seconds.** Personal-voice polling currently fetches both personal and platform catalogs every five seconds while pending. Cache stable platform choices and poll only pending voices. User-voice polling was not invoked directly because its GET can advance GPU jobs.
6. **Media preload and workspace bundle.** The studio loads its large workspace component even on library/voice routes. Thumbnail video elements preload metadata; the observed seven ready players justify measuring off-screen traffic before replacing them with lightweight stills or lazy sources. No transfer savings are claimed without network profiling.
7. **Landing page first response: 4.75 seconds; subsequent 0.72–0.82 seconds.** Home reads country headers, preventing the same static cache behavior as studio shells. Consider caching country-specific pricing separately; the first slow response alone does not prove cold-start cause.

## Local vs production

Local development tests were highly variable, including an admin-voices HTML timeout and an intermittent API 500. Production returned HTTP 200 for all 45 samples; those local failures were not reproduced in this production run. Some local API probe runs overlapped, so their timings are not isolated benchmarks. Production HTTP samples were sequential; browser checks followed the HTTP loop.

## Limits

No paid renders, prompt revisions, manual uploads or edits were initiated. Browsing the studio can invoke its existing automatic showcase seeding. Browser Performance API is unavailable in the inspection surface, so LCP, INP, bundle transfer, long tasks and exact first-frame timings are not reported. Public media HEAD checks previously passed for video, image and platform audio; merge CORS/download behavior remains a separate setup check.
