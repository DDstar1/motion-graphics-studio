"use client";

import { useEffect, useState } from "react";
import { CreditCard } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { trackEvent } from "@/lib/mixpanel";
import { Modal } from "./ui";
import ReferralPanel from "./referral-panel";

const formatNgn = (value: number) =>
  new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    maximumFractionDigits: 0,
  }).format(value);

export function WalletDialog({
  unlimited,
  balanceCents,
  reservedCents,
  freeClipsRemaining,
  freeClipsReserved,
  email,
  emailVerified,
  onClose,
  onRefresh,
}: {
  email: string;
  emailVerified: boolean;
  unlimited: boolean;
  balanceCents: number;
  reservedCents: number;
  freeClipsRemaining: number;
  freeClipsReserved: number;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}) {
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ngnPerUsd, setNgnPerUsd] = useState<number | null>(null);
  const [verified, setVerified] = useState(emailVerified);
  const [verificationMessage, setVerificationMessage] = useState("");
  const [verificationBusy, setVerificationBusy] = useState<
    "resend" | "refresh" | null
  >(null);
  const [resendSeconds, setResendSeconds] = useState(0);
  useEffect(() => {
    setVerified(emailVerified);
  }, [emailVerified]);
  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = setTimeout(
      () => setResendSeconds((seconds) => Math.max(0, seconds - 1)),
      1000,
    );
    return () => clearTimeout(timer);
  }, [resendSeconds]);
  async function resendVerification() {
    if (!supabase || !email || verificationBusy || resendSeconds > 0) return;
    setVerificationBusy("resend");
    setError("");
    setVerificationMessage("");
    try {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email,
        options: { emailRedirectTo: `${window.location.origin}/studio` },
      });
      if (error) throw error;
      setResendSeconds(60);
      setVerificationMessage(
        `Verification email sent to ${email}. Check your inbox and spam or junk folder, then click the confirmation link.`,
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not resend the verification email. Please try again.",
      );
    } finally {
      setVerificationBusy(null);
    }
  }
  async function refreshVerification() {
    if (!supabase || verificationBusy) return;
    setVerificationBusy("refresh");
    setError("");
    setVerificationMessage("");
    try {
      const { data, error } = await supabase.auth.getUser();
      if (error) throw error;
      const confirmed = Boolean(data.user?.email_confirmed_at);
      setVerified(confirmed);
      if (confirmed) {
        const refreshed = await supabase.auth.refreshSession();
        if (refreshed.error) throw refreshed.error;
        await onRefresh();
      } else
        setVerificationMessage(
          "Your email is not verified yet. Open the confirmation link in your inbox, then refresh here.",
        );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not check email verification. Please try again.",
      );
    } finally {
      setVerificationBusy(null);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/payments/flutterwave", {
      signal: controller.signal,
      cache: "no-store",
    })
      .then((response) => response.json())
      .then((body) => {
        if (typeof body.ngnPerUsd !== "number") return;
        setNgnPerUsd(body.ngnPerUsd);
        setAmount((current) =>
          current === "" ? String(Math.ceil(2 * body.ngnPerUsd)) : current,
        );
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  const usdEquivalent = ngnPerUsd ? Number(amount) / ngnPerUsd : null;
  const minNgn = ngnPerUsd ? Math.ceil(2 * ngnPerUsd) : undefined;
  const maxNgn = ngnPerUsd ? Math.floor(1000 * ngnPerUsd) : undefined;
  async function checkoutFlutterwave() {
    setBusy(true);
    setError("");
    try {
      const { data } = await supabase!.auth.getSession();
      if (!data.session) throw new Error("Sign in to add funds.");
      const response = await fetch("/api/payments/flutterwave", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${data.session.access_token}`,
        },
        body: JSON.stringify({ amountNgn: Number(amount) }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error ?? "Checkout could not be started.");
      if (typeof result.checkoutUrl !== "string")
        throw new Error("Flutterwave checkout could not be started.");
      trackEvent("wallet_checkout_started", {
        payment_provider: "flutterwave",
      });
      window.location.assign(result.checkoutUrl);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Checkout could not be started.",
      );
      setBusy(false);
    }
  }
  if (unlimited)
    return (
      <Modal
        title="Your generation wallet"
        eyebrow="OWNER ACCESS"
        onClose={onClose}
      >
        <p>
          Your account has unlimited generation credit. No wallet top-up is
          required.
        </p>
        <ReferralPanel />
      </Modal>
    );
  if (freeClipsRemaining > 0 || freeClipsReserved > 0)
    return (
      <Modal
        title="Your free clip generations"
        eyebrow="WELCOME"
        onClose={onClose}
      >
        <div className="free-clips-content">
          <p>
            <strong>{freeClipsRemaining} free clips remaining</strong>
          </p>
          {freeClipsReserved > 0 && (
            <p className="small muted">
              {freeClipsReserved} reserved for active renders.
            </p>
          )}
          <p>
            Your account includes eight free 10-second Standard video
            generations. Regenerations count too; failed or cancelled renders
            return the allowance.
          </p>
          <p className="small muted">
            You'll be asked to add credit after your free clips are used.
          </p>
          <p role="status">
            {verified
              ? "Your email is verified. You're ready to generate."
              : `Check your email${email ? ` (${email})` : ""} to unlock your 8 free clips. Click the confirmation link, then return here. Check spam or junk if it hasn't arrived.`}
          </p>
          {verificationMessage && (
            <p className="small muted" role="status">
              {verificationMessage}
            </p>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="modal-footer">
          {verified ? (
            <>
              <button
                className="button secondary"
                onClick={() => void onRefresh()}
              >
                Refresh allowance
              </button>
              <button className="button primary" onClick={onClose}>
                Continue creating
              </button>
            </>
          ) : (
            <>
              <button
                className="button secondary"
                disabled={Boolean(verificationBusy)}
                onClick={() => void refreshVerification()}
              >
                {verificationBusy === "refresh"
                  ? "Checking…"
                  : "I've verified — refresh"}
              </button>
              <button
                className="button primary"
                disabled={
                  Boolean(verificationBusy) || resendSeconds > 0 || !email
                }
                onClick={() => void resendVerification()}
              >
                {verificationBusy === "resend"
                  ? "Sending…"
                  : resendSeconds > 0
                    ? `Resend in ${resendSeconds}s`
                    : "Resend verification email"}
              </button>
            </>
          )}
        </div>
      </Modal>
    );
  return (
    <Modal title="Your generation wallet" eyebrow="WALLET" onClose={onClose}>
      <div className="wallet-balance">
        <span>Available wallet credit</span>
        <strong>${(balanceCents / 100).toFixed(2)}</strong>
        {reservedCents > 0 && (
          <small>
            ${(reservedCents / 100).toFixed(2)} reserved
            for active renders
          </small>
        )}
      </div>
      <label className="field">
        Amount to add (NGN)
        <input
          type="number"
          min={minNgn}
          max={maxNgn}
          step="100"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
      </label>
      <div className="small muted wallet-quote">
        <span>Wallet credit</span>
        <span>=</span>
        <span>
          {usdEquivalent === null || !Number.isFinite(usdEquivalent)
            ? "—"
            : `$${usdEquivalent.toFixed(2)}`}
        </span>
        <span>Minimum</span>
        <span>=</span>
        <span>{minNgn !== undefined ? formatNgn(minNgn) : "Loading…"}</span>
        <span>Maximum</span>
        <span>=</span>
        <span>{maxNgn !== undefined ? formatNgn(maxNgn) : "Loading…"}</span>
      </div>
      <ReferralPanel />
      <p className="small muted">
        Shared clip renders are free. Dedicated GPU time uses the hourly rate shown before rental. Failed clips are refunded. Payments are collected by DTECH SOFTWARE LAB
        ENTERPRISE (Nigeria); wallet credit is non-transferable, non-cash, and
        Weavemotion-only.
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-footer">
        <button className="button secondary" onClick={() => void onRefresh()}>
          Refresh balance
        </button>
        <button
          className="button primary"
          disabled={
            busy ||
            usdEquivalent === null ||
            usdEquivalent < 2 ||
            usdEquivalent > 1000
          }
          onClick={checkoutFlutterwave}
        >
          <CreditCard size={16} /> {busy ? "Opening…" : "Add funds"}
        </button>
      </div>
    </Modal>
  );
}

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function FreeWalletDialog({ balanceCents, reservedCents, onClose }: {
  balanceCents: number;
  reservedCents: number;
  onClose: () => void;
}) {
  return (
    <Modal title="Wallet" onClose={onClose}>
      <p>Weavemotion is free to use. New jobs do not use your wallet balance.</p>
      <p>Available balance {money.format(balanceCents / 100)}</p>
      {reservedCents > 0 && <p>Reserved for earlier jobs {money.format(reservedCents / 100)}</p>}
    </Modal>
  );
}
