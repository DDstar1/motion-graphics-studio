"use client";
import type { Subtitles } from "@/lib/subtitles";
import { SoundTimeline } from "./sound-timeline";
export function SubtitleEditor({
  settings,
  onChange,
  duration,
  current,
  disabled,
  state,
  onSeek,
}: {
  settings: Subtitles;
  onChange: (value: Subtitles) => void;
  duration: number;
  current: number;
  disabled: boolean;
  state: string;
  onSeek: (time: number) => void;
}) {
  return (
    <div className="subtitle-editor">
      <label className="subtitle-enable">
        <input
          type="checkbox"
          checked={settings.enabled}
          disabled={disabled}
          onChange={(event) =>
            onChange({ ...settings, enabled: event.target.checked })
          }
        />
        Subtitles on
      </label>
      <label>
        Position{" "}
        <select
          aria-label="Position"
          value={settings.position}
          disabled={disabled}
          onChange={(event) =>
            onChange({
              ...settings,
              position: event.target.value as Subtitles["position"],
            })
          }
        >
          <option value="top">Top</option>
          <option value="centre">Centre</option>
          <option value="bottom">Bottom</option>
        </select>
      </label>
      <p className="small muted">
        Sentence captions{" "}
        · Drag either end of a caption to adjust its timing. This switch only
        controls added subtitles.
      </p>
      {state !== "ready" && (
        <p role="status">
          {state === "loading"
            ? "Preparing subtitles…"
            : state === "failed"
              ? "Transcription could not finish. The video remains available."
              : "Word timings are unavailable for this video. New renders prepare them automatically."}
        </p>
      )}
      {state === "ready" && !settings.cues.length && (
        <p role="status">No timed captions are available for this clip.</p>
      )}
      {settings.cues.length > 0 && (
        <div className="subtitle-timeline-scroll">
          <div style={{ minWidth: Math.max(500, duration * 90) }}>
            <SoundTimeline
              kind="caption"
              duration={duration}
              current={current}
              disabled={disabled || !settings.enabled}
              onSeek={onSeek}
              onSelect={(id) =>
                document.getElementById(`subtitle-text-${id}`)?.focus()
              }
              sounds={settings.cues.map((c) => ({
                id: c.id,
                name: c.text,
                duration,
              }))}
              placements={settings.cues.map((c) => ({
                id: c.id,
                soundId: c.id,
                start: c.start,
                duration: c.end - c.start,
                sourceOffset: c.start,
                volume: 1,
                fadeIn: 0,
                fadeOut: 0,
              }))}
              onChange={(id, p) =>
                onChange({
                  ...settings,
                  cues: settings.cues.map((c) =>
                    c.id === id
                      ? { ...c, start: p.start, end: p.start + p.duration }
                      : c,
                  ),
                })
              }
            />
          </div>
        </div>
      )}
      <div className="subtitle-cues">
        {settings.cues.map((cue, index) => (
          <article key={cue.id} className="sound-placement-card subtitle-cue">
            <label htmlFor={`subtitle-text-${cue.id}`}>
              Caption {index + 1}
            </label>
            <input
              id={`subtitle-text-${cue.id}`}
              value={cue.text}
              maxLength={500}
              disabled={disabled || !settings.enabled}
              onChange={(event) =>
                onChange({
                  ...settings,
                  cues: settings.cues.map((c) =>
                    c.id === cue.id ? { ...c, text: event.target.value } : c,
                  ),
                })
              }
            />
            <div className="sound-placement-fields">
              <label>
                Start (seconds)
                <input
                  type="number"
                  min={0}
                  max={cue.end - 0.01}
                  step="0.01"
                  value={cue.start}
                  disabled={disabled || !settings.enabled}
                  onChange={(event) => {
                    const start = Number(event.target.value);
                    if (start >= 0 && start < cue.end)
                      onChange({
                        ...settings,
                        cues: settings.cues.map((c) =>
                          c.id === cue.id ? { ...c, start } : c,
                        ),
                      });
                  }}
                />
              </label>
              <label>
                End (seconds)
                <input
                  type="number"
                  min={cue.start + 0.01}
                  max={duration}
                  step="0.01"
                  value={cue.end}
                  disabled={disabled || !settings.enabled}
                  onChange={(event) => {
                    const end = Number(event.target.value);
                    if (end > cue.start && end <= duration)
                      onChange({
                        ...settings,
                        cues: settings.cues.map((c) =>
                          c.id === cue.id ? { ...c, end } : c,
                        ),
                      });
                  }}
                />
              </label>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
