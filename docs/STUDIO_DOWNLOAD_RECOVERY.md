# Studio asset-download recovery

The December 31, 2026 Studio loading failure was reproducible as a client `ChunkLoadError`. The JavaScript response advertised HTTP 200 and 448,300 bytes, but repeatedly terminated after approximately 65 KB. Node reported `terminated`; curl reported an incomplete HTTP/2 stream. Requests for small byte ranges succeeded, showing that the underlying asset existed. A small health-check JSON response continued to succeed, so deployment liveness checks missed the failure.

## Change

`frontend/next.config.ts` sets `X-Accel-Buffering: no` for application responses, following Next.js's documented nginx self-hosting/streaming configuration. This keeps bundles, public media and App Router responses out of nginx response buffering. Existing browser caching and API no-store policies remain intact. The first release scoped this to Next static bundles; a live browser check then revealed the same truncation on a public showcase image, so the final rule covers all app response paths.

The response-specific recovery implicates proxy buffering, but host logs were not available to establish a particular disk-capacity or temporary-directory-permission cause. Do not claim one without server evidence.

`frontend/src/app/global-error.tsx` recognizes chunk-loading failures and offers a full-page reload. An error-boundary reset can reuse a rejected dynamic-import state, whereas a new document load starts the module loader again. Ordinary rendering errors still use the existing reset action. Recovery requires an explicit button click; it does not automatically reload an editor while someone is working.

## Verification

- Production builds and targeted ESLint passed.
- Local production HTTP checks read the largest JavaScript bundle (983,740 bytes), the showcase JPEG and the health endpoint. All had the streaming header and complete bodies; immutable static caching and API no-store behavior were preserved.
- A headless browser fixture using the actual global error component verified that chunk failures cause a new document load and ordinary failures reset without navigation.
- Deployment `7d3e65e` became live successfully after the initial `e4b845c` recovery change.
- Live canonical JavaScript download completed at **448,300 bytes**.
- Live canonical `charlies-gym.jpg` completed at **120,952 bytes** and matched the repository asset exactly.
- A fresh browser request to `/studio` loaded the application scripts without page errors or failed asset downloads, then followed the expected signed-out redirect to the landing page. This check did not exercise authenticated customer project operations.

Customers already on the old error screen should refresh the tab once to load the current document. Clearing account storage or cookies is unnecessary for this download issue.

For future deployment verification, check a complete large asset transfer as well as `/api/healthz`; a successful status code alone does not prove that the response body arrived. `curl --fail --max-time 30 -o /tmp/studio-chunk.js https://weavemotion.xyz/_next/static/chunks/0yz25r_ch_20s.js` detected the original incomplete transfer despite its HTTP 200 headers.

Reference: Next.js [self-hosted streaming and nginx buffering](https://nextjs.org/docs/app/guides/self-hosting#streaming-and-suspense).
