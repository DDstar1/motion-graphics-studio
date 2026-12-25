"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, LoaderCircle, LockKeyhole } from "lucide-react";
import { supabase } from "@/lib/supabase";

export default function ResetPasswordPage() {
  const [checking, setChecking] = useState(true);
  const [validLink, setValidLink] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!supabase) {
      setError("Account connection is not configured on this deployment.");
      setChecking(false);
      return;
    }
    const client = supabase;
    let active = true;
    const checkLink = async () => {
      const code = new URLSearchParams(window.location.search).get("code");
      if (code) {
        const { error: exchangeError } = await client.auth.exchangeCodeForSession(code);
        if (exchangeError && active) setError("This reset link is invalid or has expired. Request a new one.");
      }
      const { data } = await client.auth.getSession();
      if (active) {
        setValidLink(Boolean(data.session));
        setChecking(false);
      }
    };
    void checkLink();
    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" && active) {
        setValidLink(Boolean(session));
        setChecking(false);
      }
    });
    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !validLink) return;
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    setError("");
    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError) setError(updateError.message);
    else setMessage("Your password has been updated. You can now continue to Weavemotion.");
    setBusy(false);
  }

  return (
    <main className="auth-recovery-page">
      <section className="auth-recovery-card" aria-labelledby="reset-password-title">
        <p className="eyebrow">YOUR WEAVEMOTION ACCOUNT</p>
        <h1 id="reset-password-title">Set a new password</h1>
        {checking ? (
          <p className="modal-intro auth-recovery-status"><LoaderCircle className="spin" size={17} /> Checking your reset link…</p>
        ) : !validLink ? (
          <>
            <p className="modal-intro">This reset link is invalid or has expired. Request a new password-reset email, then open its most recent link.</p>
            {error && <p className="form-error" role="alert">{error}</p>}
            <a className="button primary full-width" href="/">Return to Weavemotion</a>
          </>
        ) : message ? (
          <>
            <p className="form-success" role="status">{message}</p>
            <a className="button primary full-width" href="/studio">Continue to Studio <ArrowRight size={16} /></a>
          </>
        ) : (
          <form onSubmit={submit}>
            <p className="modal-intro">Choose a new password for your Weavemotion account.</p>
            <label className="field">
              <span><LockKeyhole size={14} /> New password</span>
              <div className="password-field">
                <input type={showPassword ? "text" : "password"} autoComplete="new-password" minLength={6} required value={password} onChange={(event) => setPassword(event.target.value)} />
                <button type="button" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((value) => !value)}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button>
              </div>
            </label>
            <label className="field">
              <span><LockKeyhole size={14} /> Confirm new password</span>
              <input type={showPassword ? "text" : "password"} autoComplete="new-password" minLength={6} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
            </label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="button primary full-width" disabled={busy} type="submit">
              {busy && <LoaderCircle className="spin" size={17} />} Update password <ArrowRight size={16} />
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
