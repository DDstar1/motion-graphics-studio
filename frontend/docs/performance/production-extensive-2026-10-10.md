# Extensive production audit — 10 October 2026

Tested https://www.clipweave.xyz after release `e7fa75f` reached READY and the production alias was confirmed. No paid renders, payments, prompt edits or manual uploads were started. Mutating generation/payment requests were intercepted by the browser audit; automatic existing-run continuation was blocked.

## Results

- 17 focused local tests passed; TypeScript and focused lint passed before release. The full studio lint check retains two previously documented story-run effect errors.
- All 45 sequential HTTP probes returned 200 across 10 pages and 5 authenticated APIs.
- All 13 functional browser checks passed, with zero page JavaScript errors.
- Desktop actions have their own rows, with Log out last. Mobile auth buttons have equal widths; mobile Open studio is about twice the width of Log out.
- Native Open studio link reaches the studio and displays seven project cards.
- Wallet requests stayed at one across studio/library/voice navigation. A return-to-page event fetched a fresh balance.
- Platform catalogue requests stayed at one when reopening Voices; manual refresh increased the count to two.
- Pending private-voice polling fetched only the private endpoint. This check used a mocked queued voice to avoid real generation.
- The saved 21-clip project opened with seven video elements and zero video-signing requests.
- Unauthenticated wallet and admin requests were rejected. Admin, referrals, contact and privacy routes responded successfully.
- Showcase playback stopped when its card became inactive, with controls removed.

## Speed and remaining bottlenecks

| API | Median full HTTP response |
| --- | --- |
| Admin analytics | 1,778 ms |
| Wallet | 1,128 ms |
| Admin voices | 1,121 ms |
| Platform voices | 722 ms |

The initial studio browser check took about 8.8 seconds from clicking the link until project cards were found. Opening the 21-clip project and finding Scene brief took about 30.1 seconds in one sample. These include network, browser loading and automation overhead; they are not isolated backend timings or Core Web Vitals. The account caches help repeated navigation but do not eliminate initial JavaScript, authentication and project loading.

Next priority: instrument first usable studio/project load, identify heavy JavaScript and sequential data waits, then split tool bundles or reduce unnecessary media loads based on those traces. API response medians alone cannot locate the cause of the 30-second browser sample.

## Test repairs and limits

Initial menu assertions selected a separate landing-page Open studio link rather than the menu item. Selectors were scoped to the account menu and rerun successfully. The showcase test initially timed out waiting for network idle; a subsequent click before hydration was ignored. Waiting for working navigation before testing playback passed. These are recorded in the raw functional results; background network idle is not treated as page usability.

This is one browser run and three HTTP samples per route, not a concurrent-user load test. Payment/refund correctness, GPU recruitment and paid rendering were not end-to-end tested. No claim of LCP/INP improvements is made.

Raw results: `production-functional-2026-10-10.json`, `production-speed-followup-2026-10-10.json`. HTTP comparison: `production-audit-followup-2026-10-10.md`.
