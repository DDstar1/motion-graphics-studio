# Motion render references and repair handoff

For preparation disappearing after navigation, see [render preparation lifecycle](MOTION_RENDER_RETURN.md). That fix is separate from the unfinished source-repair coordinator described below.

## Reference contract fix

Project `ed2ea459-8e5e-452b-ad9b-020feb58f84c` was reported to have failed revisions 1 and 3 with `references.map/filter is not a function`. The submission code sent an ID-to-path dictionary. Generated code expected an array.

New submissions now send `references` as an array of `{ id, file, assetPath }` records. Both path fields point to the same bundled `assets/ref-ID.webp`. No references means `[]`. The generation contract describes this shape and requires:

```ts
const refs = Array.isArray(references) ? references : [];
```

All array operations must use `refs`, with item validation before reading fields. Missing, null, dictionaries and single-reference objects must not throw. Malformed non-array values intentionally fall back to no references, rather than guessing their meaning. Use `refs.find` for ID lookup and `staticFile(ref.file)` for validated local paths.

This change applies to new submissions/generations. It does not rewrite saved source, alter existing worker jobs, or resubmit failed versions. A mocked submission regression checks actual worker JSON with zero and nonzero references, including working `filter/map` and bundled paths. No paid render is required for that check.

Validation: five targeted submission/authentication/recovery tests and the production build passed. Standard targeted lint still reports the existing `no-explicit-any` and `no-require-imports` violations on untouched lines in `motion-graphics.ts`; it passes with just those two rules disabled for this check.

## Repair status and remaining work

Do not infer repair lineage from revision numbers or successful output. Revisions 2 and 4 were reported completed, but no parent linkage was verified. The reported failed rows still had queued repair state; no database rows were changed as part of this fix.

There are two distinct repair paths in the checkout:

- `frontend/src/app/api/motion-graphics/state/route.ts` conditionally starts one source-repair attempt for an eligible latest failed worker job during polling. Its previous comment saying repairs were disabled was inaccurate: the condition is active. This path does not establish parent/child linkage.
- `frontend/src/app/api/motion-graphics/repair/route.ts` and `supabase/migrations/20261226000001_motion_repair_service.sql` contain a separate draft claim/reserve service. Its scheduling, authentication, source/context handling, asset preservation and reservation-to-submission identity need review before treating it as a reliable background repair service.

Follow-up work: choose one repair coordinator; verify authenticated scheduling, atomic claims and lease recovery; ensure the reserved child ID is the submitted ID; persist parent/child linkage; preserve original binary assets; avoid double billing; and test successful/failed repairs, stale claims and concurrent polling. Keep the original error separate from repair errors. Reconcile existing queued rows only after verifying each row's worker and child state.

The separate reported RLS advisories for `public.trades_custom_users` and `public.trades_strategies` are outside this render fix. Investigate actual clients and ownership rules before changing policies; no database security changes were made here.
