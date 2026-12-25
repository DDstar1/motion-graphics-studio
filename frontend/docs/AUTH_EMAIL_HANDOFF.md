# Authentication email handoff — 2026-09-25

The owner wants three flows: **forgot password**, **reset password**, and
**sign-up email confirmation**. The app flows were implemented on 2026-09-25;
email delivery and Supabase redirect settings still need a real-world check.

## Email delivery (done by the owner, not yet tested)

- Supabase Auth sends through **Resend** SMTP (Authentication → Emails → SMTP
  Settings): host `smtp.resend.com`, port `465`, username `resend`, password a
  Resend API key, sender `support@clipweave.xyz`, sender name `ClipWeave`.
  Supabase's built-in mailer allowed only 2 emails/hour; custom SMTP starts at
  30/hour and is raised under Authentication → Rate Limits.
- `clipweave.xyz` is verified in Resend. DNS is hosted at Namecheap (verified
  2026-09-25): DKIM TXT at `resend._domainkey`, bounce MX and SPF TXT at
  `send`, DMARC `v=DMARC1; p=none;` at `_dmarc`.
- **Receiving** mail for `clipweave.xyz` is Zoho Mail (root MX `mx.zoho.com`,
  root SPF `v=spf1 include:zohomail.com ~all`). Do not merge Resend into the
  root SPF record; its records live on the `send` subdomain.
- **The Supabase project is shared** (`general_db`, also used by other apps such
  as StratVault). SMTP settings, email templates, rate limits and the redirect
  allow list apply to every app on it.
- Not yet verified: a real sign-up email arriving from
  `support@clipweave.xyz`, and whether "Confirm email" is enabled
  (Authentication → Sign In / Providers → Email). Resend's Emails log shows
  every send.

## Templates and deliverability (2026-09-25)

- The owner pasted branded **Confirm signup** and **Reset password** templates
  into Supabase (subjects "Confirm your ClipWeave account" and "Reset your
  ClipWeave password"). They use `{{ .ConfirmationURL }}` and show the logo from
  `https://www.clipweave.xyz/brand/clipweave-mark-email.png` (96 px, 7 KB copy of
  `public/brand/clipweave-mark.png`; keep that file deployed). Templates are
  shared with every app on `general_db`.
- The first test email landed in Gmail spam (new domain, no sending history).
  The sign-up and reset success messages in `studio-forms.tsx` tell users to
  check spam. Recommended: turn off Resend click/open tracking for the domain,
  and consider DMARC `p=quarantine` once sending is established.
- A Google-created account has no password; its owner sets one through
  Forgot password. Supabase links Google to an existing email account with the
  same verified address automatically.

## Authentication code now in place

- `src/lib/supabase.ts`: the browser client is
  `createClient(url, publishableKey)` with default auth options
  (`@supabase/supabase-js` 2.112.2); check which link flow (implicit hash or
  PKCE code) that version uses before building the reset page.
  `signInWithGoogle()` redirects back to the current `/studio...` path, or
  `/studio`.
- `src/components/studio-forms.tsx`, `AuthForm`: supports sign-in, account
  creation, and a forgot-password state. Sign-up uses
  `emailRedirectTo: <current-origin>/studio`; forgot password sends to
  `<current-origin>/reset-password`. It deliberately gives the same success
  response whether or not an email belongs to an account.
- `src/app/reset-password/page.tsx`: public client page which accepts the
  Supabase recovery session (PKCE `code` or the normal browser session), lets
  the user choose a password, and calls `supabase.auth.updateUser({ password })`.
- Used from `src/components/landing-auth-button.tsx` (landing page; success
  goes to `/studio`) and `src/components/studio.tsx` (about line 2526).
- Session changes are observed with `onAuthStateChange` in `studio.tsx` (about
  line 152), `landing-auth-button.tsx` and `admin-dashboard.tsx`. There is no
  `PASSWORD_RECOVERY` handling and no reset-password page.
- App profiles (`comfyTR_custom_users`) are created by a database trigger from
  `auth.users`; see `supabase/README.md`.

## Remaining Supabase checks

1. **Supabase URL configuration:** every redirect URL (production `www`,
   and `http://localhost:3000/...` for local testing) must be in the
   Authentication → URL Configuration allow list. Keep the Site URL compatible
   with the other apps on the shared project.
2. Confirm that **Confirm email** is enabled for Email under Authentication →
   Sign In / Providers, then test one signup and one reset email in production.
   Supabase's Auth logs and Resend's Emails log will show delivery failures.
3. Optionally brand the Confirm signup and Reset password templates
   (Authentication → Email Templates); remember they are shared.

Read `frontend/AGENTS.md` first: this Next.js version differs from older ones,
and its docs are in `node_modules/next/dist/docs/`.
