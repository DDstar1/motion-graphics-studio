"use client";

import { soundColour } from "@/lib/sound-colour";

import { type CSSProperties, type KeyboardEvent, type PointerEvent, useId, useRef, useState } from "react";
import { Film, GripVertical } from "lucide-react";
import type { SoundPlacement } from "@/lib/background-sounds";
import { adjustSoundPlacement, type SoundTimelineAction } from "@/lib/background-sound-timeline";

const time = (seconds: number) => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, "0")}`;
type Sound = { id: string; name: string; duration: number };
type Drag = { pointerId: number; x: number; width: number; original: SoundPlacement; action: SoundTimelineAction; moved: boolean };

export function SoundTimeline({ placements, sounds, duration, current, disabled, onSeek, onChange, onSelect, kind = "sound" }: {
  kind?: "sound" | "caption"; placements: SoundPlacement[]; sounds: Sound[]; duration: number; current: number; disabled: boolean;
  onSeek: (time: number) => void; onChange: (id: string, placement: SoundPlacement) => void; onSelect: (id: string) => void;
}) {
  const id = useId();
  const itemLabel = kind === "caption" ? "Caption" : "Sound";
  const axis = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const [active, setActive] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const safeDuration = duration || 0.01;
  const percent = (value: number) => Math.max(0, Math.min(100, value / safeDuration * 100));

  function update(original: SoundPlacement, action: SoundTimelineAction, target: number) {
    const sound = sounds.find(item => item.id === original.soundId);
    const next = adjustSoundPlacement(original, action, target, duration, sound?.duration);
    onChange(original.id, next);
    return next;
  }

  function begin(event: PointerEvent<HTMLButtonElement>, placement: SoundPlacement, action: SoundTimelineAction) {
    if (disabled || !duration || !event.isPrimary || event.button !== 0 || !axis.current) return;
    event.preventDefault(); event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    const width = axis.current.getBoundingClientRect().width;
    if (!width) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, x: event.clientX, width, original: { ...placement }, action, moved: false };
    suppressClick.current = false; setActive(placement.id);
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const distance = event.clientX - gesture.x;
    if (Math.abs(distance) > 3) gesture.moved = true;
    if (!gesture.moved) return;
    const origin = gesture.action === "end" ? gesture.original.start + gesture.original.duration : gesture.original.start;
    update(gesture.original, gesture.action, origin + distance / gesture.width * duration);
  }

  function finish(event: PointerEvent<HTMLButtonElement>, cancel = false) {
    const gesture = drag.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    drag.current = null;
    suppressClick.current = gesture.action === "move" && gesture.moved;
    if (cancel) onChange(gesture.original.id, gesture.original);
    else {
      const placement = placements.find(item => item.id === gesture.original.id) ?? gesture.original;
      setAnnouncement(`${itemLabel} ${placements.findIndex(item => item.id === placement.id) + 1}: ${time(placement.start)} to ${time(placement.start + placement.duration)}.`);
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function key(event: KeyboardEvent<HTMLButtonElement>, placement: SoundPlacement, action: SoundTimelineAction) {
    if (event.key === "Escape" && drag.current) {
      onChange(drag.current.original.id, drag.current.original); drag.current = null; event.preventDefault(); return;
    }
    const direction = ["ArrowLeft", "ArrowDown"].includes(event.key) ? -1 : ["ArrowRight", "ArrowUp"].includes(event.key) ? 1 : 0;
    if (!direction && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const origin = action === "end" ? placement.start + placement.duration : placement.start;
    const target = event.key === "Home" ? 0 : event.key === "End" ? duration : origin + direction * (event.shiftKey ? 1 : 0.1);
    const next = update(placement, action, target);
    setActive(placement.id);
    setAnnouncement(`${itemLabel} ${placements.findIndex(item => item.id === placement.id) + 1}: ${time(next.start)} to ${time(next.start + next.duration)}.`);
  }

  return <div className={`sound-edited-timeline sound-multitrack-timeline${kind === "caption" ? " is-captions" : ""}`}>
    <div className="sound-edited-timeline-label"><strong>{kind === "caption" ? "Caption timing · original video" : "Edited video"}</strong><span>{time(current)} / {time(duration)}</span></div>
    <p className="sound-timeline-hint" id={`${id}-hint`}>Drag a {kind} to move it. Drag either edge to trim.</p>
    <div className="sound-timeline-gutters">
      <div ref={axis} className="sound-timeline-axis" role="group" aria-label={kind === "caption" ? "Video and subtitle timeline" : "Edited video and background sound timeline"} aria-describedby={`${id}-hint`}>
        <div className="sound-timeline-ruler" aria-hidden="true">{Array.from({ length: 5 }, (_, index) => <span key={index} style={{ left: `${index * 25}%` }}>{time(duration * index / 4)}</span>)}</div>
        <div className="sound-timeline-video"><Film size={14} aria-hidden="true" /><span>Video</span>
          <input type="range" min={0} max={safeDuration} step="0.01" value={Math.min(current, duration)} aria-label="Seek edited video" disabled={disabled || !duration} onChange={event => onSeek(Number(event.target.value))} />
        </div>
        <div className="sound-timeline-lanes">{placements.map((placement, index) => {
          const sound = sounds.find(item => item.id === placement.soundId);
          const end = placement.start + placement.duration;
          const style: CSSProperties = { ...soundColour(placement.soundId), left: `${percent(placement.start)}%`, width: `${Math.max(0.3, percent(end) - percent(placement.start))}%` };
          const shared = { disabled: disabled || !duration, onPointerMove: move, onPointerUp: (event: PointerEvent<HTMLButtonElement>) => finish(event),
            onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => finish(event, true), onLostPointerCapture: (event: PointerEvent<HTMLButtonElement>) => finish(event, true) };
          return <div className="sound-timeline-lane" key={placement.id}>
            <div className={`sound-timeline-clip${active === placement.id ? " is-active" : ""}`} style={style} data-sound-number={index + 1}>
              <button type="button" className="sound-timeline-edge is-start" {...shared} role="slider" aria-label={`${itemLabel} ${index + 1} start`} aria-orientation="horizontal" aria-valuemin={Math.max(0, placement.start - placement.sourceOffset)} aria-valuemax={Math.max(0, Math.min(duration, end) - 0.01)} aria-valuenow={placement.start} aria-valuetext={time(placement.start)} onPointerDown={event => begin(event, placement, "start")} onKeyDown={event => key(event, placement, "start")} onClick={event => event.stopPropagation()}><GripVertical size={15} aria-hidden="true" /></button>
              <button type="button" className="sound-timeline-clip-body" {...shared} title={`${index + 1}. ${sound?.name ?? "Saved sound"} · ${time(placement.start)}–${time(end)}`} aria-label={`${itemLabel} ${index + 1}: ${sound?.name ?? "Saved sound"}. Move sound or open settings.`} onPointerDown={event => begin(event, placement, "move")} onKeyDown={event => key(event, placement, "move")} onClick={() => { if (suppressClick.current) { suppressClick.current = false; return; } setActive(placement.id); onSelect(placement.id); }}>
                <span className="sound-timeline-number" aria-hidden="true">{index + 1}</span><span className="sound-timeline-name">{sound?.name ?? `${itemLabel} ${index + 1}`}</span>
              </button>
              <button type="button" className="sound-timeline-edge is-end" {...shared} role="slider" aria-label={`${itemLabel} ${index + 1} end`} aria-orientation="horizontal" aria-valuemin={placement.start + 0.01} aria-valuemax={Math.min(duration, placement.start + (sound?.duration ?? placement.sourceOffset + placement.duration) - placement.sourceOffset)} aria-valuenow={end} aria-valuetext={time(end)} onPointerDown={event => begin(event, placement, "end")} onKeyDown={event => key(event, placement, "end")} onClick={event => event.stopPropagation()}><GripVertical size={15} aria-hidden="true" /></button>
            </div>
          </div>;
        })}</div>
        <span className="sound-timeline-playhead" style={{ left: `${percent(current)}%` }} aria-hidden="true" />
      </div>
    </div>
    <span className="sr-only" role="status" aria-live="polite">{announcement}</span>
  </div>;
}
