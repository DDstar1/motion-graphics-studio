type PreviewAudio = Pick<HTMLAudioElement, "error" | "paused" | "play" | "pause" | "load">;

/** One pending play per element. Stopping invalidates callbacks from that attempt. */
export class SoundPreviewPlayback {
  private attempt = 0;
  private pending: Promise<void> | null = null;
  private readonly audio: PreviewAudio;
  priming = false;

  constructor(audio: PreviewAudio) { this.audio = audio; }

  prime(onFailure: (failure: unknown) => void) {
    this.pause();
    // A media element retains a failed load until explicitly reset, even when
    // the next attempt uses the same (still valid) signed playback URL.
    if (this.audio.error) this.audio.load();
    this.priming = true;
    this.requestPlay(onFailure, true);
  }

  play(onFailure: (failure: unknown) => void) {
    if (!this.pending && this.audio.paused) this.requestPlay(onFailure, false);
  }

  pause() {
    this.attempt++;
    this.pending = null;
    this.priming = false;
    this.audio.pause();
  }

  private requestPlay(onFailure: (failure: unknown) => void, pauseAfter: boolean) {
    const attempt = this.attempt;
    const failed = (failure: unknown) => {
      if (attempt === this.attempt && soundPreviewError(failure)) onFailure(failure);
    };
    let pending: Promise<void>;
    try { pending = this.audio.play(); }
    catch (failure) { this.priming = false; failed(failure); return; }
    this.pending = pending;
    void pending.then(() => {
      if (attempt === this.attempt && pauseAfter) this.audio.pause();
    }).catch(failed).finally(() => {
      if (this.pending === pending) { this.pending = null; this.priming = false; }
    });
  }
}

/** Do not display raw browser messages: they may contain private playback URLs. */
export function soundPreviewError(failure: unknown): string | null {
  const name = typeof failure === "object" && failure && "name" in failure ? failure.name : "";
  if (name === "AbortError") return null;
  if (name === "NotAllowedError")
    return "Your browser blocked sound playback. Tap Preview edits again to enable it.";
  if (name === "NotSupportedError" || name === "NetworkError")
    return "The background sound could not load. Check your connection, refresh sounds, then tap Preview edits again.";
  return "The background sound preview was interrupted. Tap Preview edits to try again.";
}
