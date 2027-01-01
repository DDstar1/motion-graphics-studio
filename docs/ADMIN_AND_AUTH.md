# Weavemotion owner dashboard, showcase and Google login

## Owner dashboard

Sign in to Weavemotion, then open `/admin` (also linked from the owner’s Studio account settings).
The API verifies the current Supabase Auth user with `getUser` on every request.
It permits only the confirmed owner email already used by `comfyTR_admin_records`.
Browser metadata, claimed roles and unverified JWT contents cannot grant access.
Signed-out visitors and other accounts receive 404 responses. All admin JSON is private/no-store.

The dashboard contains:
- Overview: estimated website browsers/sessions, Weavemotion users, creators and completed video counts.
- Accounts: name/email search, video filters, account creation/provider, wallet balance, project/video counts, and account detail with confirmation and last Weavemotion visit.
- Generations: motion video versions and recorded motion AI operations, with status, provider/model, project and time.
- Visits: latest 50 sessions within the reporting period, including anonymous vs authenticated, page category, device category and referrer hostname.

Account/project/video totals cover all recorded history. Traffic and generation tables use the selected 7/30/90-day period.
The dashboard is strictly scoped to Weavemotion. An account qualifies only through a motion project, a recorded Weavemotion generation, or a verified visit in this site's private activity store. Shared-auth registration alone does not qualify.
The API filters profiles and balances before returning data; there is no all-app account mode in the UI. Account detail requests also verify membership and return 404 for unrelated accounts. Global Auth last-sign-in activity is not returned because it can originate in another app.
Generation rows linked to a non-Weavemotion project are excluded even if their action name starts with `motion`. Unattached operations qualify only through the Weavemotion `motion_` / `motion-` action namespace.
The “Account created” date is the underlying account's creation date, not an inferred Weavemotion signup date. Older accounts without recorded Weavemotion activity remain excluded; anonymous visitors are shown only in website traffic.
Existing provider operation logs may be incomplete; version rows remain the source for completed video counts.
Snapshots cache for 30 seconds. Query/listing limits are surfaced as partial coverage rather than silently reported as totals.

### Visitor storage and privacy

Anonymous visits cannot be reconstructed retroactively. First-party tracking begins with this deployment.
A browser gets a random local visitor ID and a 30-minute idle session ID; daily storage keys deduplicate refreshes and route changes.
Only a SHA-256 browser identifier, session timing, last page category, coarse device, referrer hostname and optional verified account ID are stored.
No raw IP, full user agent, project URL/ID, query string, fragment, prompt, form values, passwords or tokens are retained in analytics.
Do Not Track / Global Privacy Control and known crawlers are excluded. Blocking tracking or storage reduces coverage.
These are browser estimates, not unique individual people. A session spanning midnight is counted on each day.

**Never put visitor/account records in the public R2 media bucket.**
Records use the dedicated **private** Supabase Storage bucket `weavemotion-site-activity`.
This production bucket has already been provisioned. For another deployment, run:

```sh
cd frontend
node scripts/setup-site-activity.mjs
```

Use the existing Supabase URL + server service-key variables. No additional environment secret, SQL migration or public bucket policy is needed.
Only service-side admin/collector code reads or writes this bucket. Anonymous/authenticated browser clients have no storage policies for it.
Public collector POSTs are same-origin, size/schema validated, bounded by an in-memory abuse limit, and accept account IDs only from verified authentication.
Visitor failure is non-blocking for the website; the admin dashboard explicitly reports traffic unavailability.

The dashboard is read-only: it does not expose credentials, impersonate users, alter balances or delete accounts.
Advanced legacy admin screens lacked their API endpoints and are no longer advertised in the primary navigation.

## Google login: shared Supabase redirect configuration

Google now returns to `/auth/callback` using PKCE. The callback exchanges the one-time code, removes grants from browser history and returns to a validated internal Studio/admin path.
Arbitrary destinations and query strings are discarded. Password-recovery/email-confirmation auto-detection remains enabled on their existing routes.

The reported return to `www.stratvault.xyz` suggests the shared Auth deployment is falling back to its configured Site URL.
An application callback cannot override a Supabase redirect allowlist rejection.
In Supabase **Authentication → URL Configuration → Redirect URLs**, append:

```
https://weavemotion.xyz/**
https://www.weavemotion.xyz/**
```

Preserve existing redirect entries and the Site URL for the other applications.
The wildcard covers this app’s OAuth callback, signup confirmation and password-reset paths.
Narrower exact per-route entries are possible if every existing email return path is included.
Production code does not require a Supabase management token; this dashboard setting requires project-settings access.
After updating the list, start a fresh Google sign-in from Weavemotion. Do not reuse or paste token-bearing callback links.
Google’s own OAuth authorized callback remains the Supabase `/auth/v1/callback` address; it is separate from this app return URL.

## Showcase

The three latest owned exports were copied to public `videos/showcase/` objects:
- `weavemotion-centre-stage.mp4` — Claude 3D comparison export.
- `weavemotion-make-your-move.mp4` — Astra 6.3 3D comparison export.
- `tailor-seasonal-offer.mp4` — seasonal tailor ad with MiniMax backgrounds.

Posters live in `frontend/public/landing/motion/`. No new media was generated or billed.
The existing continuous carousel, portrait layout, reduced-motion preference and single-video playback behavior are preserved.
Adding comparison exports does not enable experimental 3D generation for users.

## Validation

- Production build and targeted ESLint passed. The signed-out access regression suite passed all 16 desktop/mobile tests. Its header fixtures use an explicit string map because Next also type-checks E2E files during production builds.
- Six unit tests cover verified-owner access, private response caching, session deduplication, payload/identity validation, strict Weavemotion account and operation scoping, unrelated-account detail rejection, safe OAuth returns and excluded analytics routes.
- Real service-side read confirmed existing account/project/version schema and counts without exposing private prompts or source code.
- Local production API checks confirmed missing/invalid bearer tokens get 404 for every new admin endpoint; collector origin/schema validation and privacy opt-out passed.
- A temporary collector record was written and removed. Both anonymous Storage download and public-object access were denied by the live private bucket.
- Browser fixtures exercised actual components at 1440px and 390px: filters, account details, activity, no page overflow, denied access without private-data requests, callback success/failure, eight showcase items, manual navigation and exclusive playback.
- All three public showcase MP4s returned valid HTTP 206 byte ranges. Posters were extracted from their existing exports.
- Full Google OAuth sign-in still requires the project redirect configuration above and a fresh user sign-in; a mocked callback is not an end-to-end Google login verification.
