"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useStudioStore } from "@/lib/studio-store";
import { Modal } from "./ui";

type Rental = {
  id: string;
  status: string;
  fast: boolean;
  hourly_cents: number;
  idle_since: string | null;
  current_job: string | null;
};
type Quote = {
  rental: Rental;
  startupMessage: string;
  balanceCents: number;
  requiredCents: number;
};
// Whole cents for display; holds round up so the shown amount is never short.
const money = (cents: number) =>
  ((Math.ceil(cents - 1e-9) || 0) / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });

async function rentalRequest(body?: Record<string, unknown>) {
  const session = await supabase?.auth.getSession();
  const token = session?.data.session?.access_token;
  if (!token) throw new Error("Sign in to rent a GPU.");
  const response = await fetch("/api/gpu-rentals", {
    method: body ? "POST" : "GET",
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "The rental is unavailable.");
  return data;
}

export function GpuRentalControl({
  profile = "standard",
  manageOnly,
  queueAhead,
  queueEstimate,
  jobId,
  story,
  disabled,
  onConfirm,
}: {
  profile?: string;
  manageOnly?: boolean;
  queueAhead?: number;
  queueEstimate?: string;
  jobId?: string;
  story?: boolean;
  disabled?: boolean;
  onConfirm?: (id: string, limitCents?: number) => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [fast, setFast] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null),
    [live, setLive] = useState<Rental | null>(null),
    [error, setError] = useState("");
  const [spendLimit, setSpendLimit] = useState("");
  const [now, setNow] = useState(Date.now);
  const wallet = useStudioStore((s) => s.wallet);
  useEffect(() => {
    let cancelled = false;
    const refresh = () =>
      rentalRequest()
        .then((data) => {
          if (!cancelled) {
            setLive(data.rental);
            setNow(Date.now());
          }
        })
        .catch(() => {});
    void refresh();
    const timer = setInterval(refresh, 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);
  async function requestQuote(speed: boolean) {
    setOpen(true);
    setBusy(true);
    setError("");
    setQuote(null);
    setFast(speed);
    try {
      const next: Quote = await rentalRequest({
        action: "quote",
        profile,
        fast: speed,
      });
      setQuote(next);
      setFast(next.rental.fast);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function confirm() {
    if (!quote) return;
    setBusy(true);
    setError("");
    try {
      if (jobId)
        await rentalRequest({
          action: "attach",
          jobId,
          rentalId: quote.rental.id,
          story: Boolean(story),
        });
      else
        await onConfirm?.(
          quote.rental.id,
          story && spendLimit
            ? Math.round(Number(spendLimit) * 100)
            : undefined,
        );
      setOpen(false);
      setLive((await rentalRequest()).rental);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const placeholder = <span className="rental-skeleton" aria-hidden="true" />;
  const missing = quote
    ? Math.max(0, quote.requiredCents - quote.balanceCents)
    : 0;
  const minutes = live?.idle_since
    ? Math.max(
        0,
        Math.ceil((Date.parse(live.idle_since) + 10 * 60000 - now) / 60000),
      )
    : null;
  return (
    <div className="gpu-rental-control">
      {live && (
        <p aria-live="polite">
          Your GPU · {money(live.hourly_cents)}/hr
          {minutes !== null ? ` · Releases in ${minutes} min` : ""}
        </p>
      )}
      {!wallet.free_generation && !manageOnly && (!live?.current_job || live.current_job !== jobId) && (
        <button
          type="button"
          className="button secondary"
          disabled={disabled || busy || live?.status === "releasing"}
          onClick={() => void requestQuote(live?.fast ?? false)}
        >
          {live
            ? "Use my GPU"
            : jobId
              ? "Skip the queue · Rent a GPU"
              : "Rent a GPU"}
        </button>
      )}
      {live && (
        <button
          type="button"
          className="button secondary"
          disabled={busy || live.status === "releasing"}
          onClick={async () => {
            setBusy(true);
            try {
              await rentalRequest({ action: "release", rentalId: live.id });
              setLive((await rentalRequest()).rental);
            } catch (reason) {
              setError((reason as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {live.current_job
            ? "Release after this clip · continue story for free"
            : "Release GPU now"}
        </button>
      )}
      {!open && error && <p role="alert">{error}</p>}
      {open && (
        <Modal
          title={
            story
              ? "Dedicated GPU for this story"
              : "Dedicated GPU for this clip"
          }
          onClose={() => setOpen(false)}
        >
          <div className="field">
            <label htmlFor="gpu-rental-speed">Generation speed</label>
            <select
              id="gpu-rental-speed"
              value={fast ? "fast" : "standard"}
              disabled={busy || !!live}
              onChange={(e) => void requestQuote(e.target.value === "fast")}
            >
              <option value="standard">Standard</option>
              <option value="fast">Fast · datacenter</option>
            </select>
          </div>
          {/* While a quote loads, the same layout shows placeholders so the
              dialog keeps its size instead of jumping when prices arrive. */}
          {(quote || busy) && (
            <>
              <dl className="rental-summary" aria-busy={!quote}>
                <div><dt>Price</dt><dd>{quote ? <>{money(quote.rental.hourly_cents)}<small>/hour</small></> : placeholder}</dd></div>
                <div><dt>Held per clip</dt><dd>{quote ? money(quote.rental.hourly_cents) : placeholder}</dd></div>
                <div className={missing > 0 ? "is-short" : undefined}><dt>Your balance</dt><dd>{quote ? money(quote.balanceCents) : placeholder}</dd></div>
              </dl>
              {queueAhead !== undefined && (
                <p className="field-hint">
                  Free queue: {queueAhead === 0 ? "you’re next" :
                    `${queueAhead} clip${queueAhead === 1 ? "" : "s"} ahead`}
                  {queueEstimate && <> · starts {queueEstimate}</>}
                </p>
              )}
              <ul className="rental-terms">
                <li>{quote ? quote.startupMessage : <span className="rental-skeleton rental-skeleton-lines" aria-hidden="true" />}</li>
                <li>Unused credit returns to your wallet.</li>
                <li>Idle time after your last clip is billed for up to 20 min. Release the GPU to stop it sooner.</li>
                {story && <li>The story pauses if your balance can’t cover the next clip.</li>}
                <li>If the GPU becomes unavailable, allocation is retried for your account.</li>
              </ul>
              {story && !jobId && (
                <div className="field">
                  <label htmlFor="gpu-rental-budget">Story budget (optional, USD)</label>
                  <input
                    id="gpu-rental-budget"
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={spendLimit}
                    onChange={(e) => setSpendLimit(e.target.value)}
                  />
                </div>
              )}
              {missing > 0 ? (<>
                <button
                  className="button primary"
                  onClick={() => {
                    setOpen(false);
                    useStudioStore.getState().setDialog("rental-wallet");
                  }}
                >
                  Add funds · {money(missing)} needed
                </button>
              </>) : (
                <button
                  type="button"
                  className="button primary"
                  disabled={
                    busy || !quote ||
                    Boolean(
                      spendLimit &&
                      Number(spendLimit) * 100 < quote.requiredCents,
                    )
                  }
                  onClick={() => void confirm()}
                >
                  {!quote
                    ? <span role="status">Checking available GPUs…</span>
                    : jobId
                      ? "Move to dedicated GPU"
                      : `Confirm and generate at ${money(quote.rental.hourly_cents)}/hr`}
                </button>
              )}
              {/* Always reserve this line so the dialog does not grow when the price arrives. */}
              <p className="field-hint" aria-hidden={!(missing > 0 && missing < 200)}>
                {missing > 0 && missing < 200 ? "Minimum top-up is $2.00." : "\u00a0"}
              </p>
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </Modal>
      )}
    </div>
  );
}
