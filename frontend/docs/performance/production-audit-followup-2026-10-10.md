# Production speed follow-up — 10 October 2026

Release: `e7fa75f`. Three sequential samples per route, including full response reading from this machine. API requests use the authorized owner account. HTML measurements cover the response shell, not hydration, LCP, or time to usable data. No paid generation or prompt edits were initiated.

| Route | Previous median | New median | Range | Status |
| --- | --- | --- | --- | --- |
| / | 822 ms | 823 ms | 688–1829 ms | 200 |
| /studio | 226 ms | 581 ms | 139–660 ms | 200 |
| /studio/projects/8c61f0f1-60fa-42c1-876e-87ab4259408c?tab=clips | 403 ms | 691 ms | 484–1086 ms | 200 |
| /studio/library | 375 ms | 153 ms | 110–894 ms | 200 |
| /studio/voices | 399 ms | 156 ms | 100–721 ms | 200 |
| /admin | 132 ms | 152 ms | 111–920 ms | 200 |
| /admin/voices | 343 ms | 185 ms | 145–705 ms | 200 |
| /referrals | 432 ms | 422 ms | 396–528 ms | 200 |
| /contact | 134 ms | 297 ms | 147–637 ms | 200 |
| /privacy | 163 ms | 149 ms | 145–696 ms | 200 |
| /api/wallet | 1338 ms | 1128 ms | 770–1229 ms | 200 |
| /api/platform-voices | 554 ms | 722 ms | 488–758 ms | 200 |
| /api/admin/voices | 849 ms | 1121 ms | 1024–1633 ms | 200 |
| /api/admin/analytics?days=30 | 2862 ms | 1778 ms | 1637–1808 ms | 200 |
| /api/admin/payment-mode | 556 ms | 701 ms | 697–1154 ms | 200 |

The comparison uses small samples taken at different times; network conditions and server warmth can affect results. It does not isolate the cause of each timing change. Project asset parallelism, deferred archives and background showcase preparation require browser/database traces to measure their full interaction benefit. Inactive showcase video preload is disabled, but this HTTP audit does not measure media transfer savings.
