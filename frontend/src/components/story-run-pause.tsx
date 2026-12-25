"use client";

import { useState } from "react";

export function StoryRunPause({ message, isAdmin, onAddFunds, onResume }: {
  message: string;
  isAdmin: boolean;
  onAddFunds: () => void;
  onResume: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fundingPause = /Add \$[\d.]+|INSUFFICIENT_FUNDS|Add funds/i.test(message);
  const detail = isAdmin && fundingPause
    ? "Your progress is saved. Admin generation doesn’t require a top-up."
    : message.replace("Story paused before", "Paused before").replace("to continue this rental.", "to continue.");
  return <section className="story-run-pause" aria-label="Paused story generation">
    <div role="status">
      <h3>Generation paused</h3>
      <p>{detail}</p>
    </div>
    <div className="story-run-pause-actions">
      {!isAdmin && fundingPause && <button className="button primary" onClick={onAddFunds} disabled={busy}>Add funds</button>}
      <button className={`button ${isAdmin ? "primary" : "secondary"}`} disabled={busy} onClick={async () => {
        setBusy(true); setError("");
        try { await onResume(); }
        catch (e) { setError(e instanceof Error ? e.message : "Could not resume generation. Please try again."); }
        finally { setBusy(false); }
      }}>{busy ? "Resuming…" : "Resume generation"}</button>
    </div>
    {error && <p className="story-run-pause-error" role="alert">{error}</p>}
  </section>;
}
