import type { Soundtrack } from "@/lib/studio-model";

export type PlaybackSettings = { soundtrack?: Soundtrack; subtitles?: boolean };

/** "Story default (ElevenLabs)": shows which story setting a clip is following. */
export function storyDefaultLabel(inherited: string | undefined) {
  return inherited ? `Story default (${inherited})` : "Story default";
}

export function PlaybackSelectors({ value, inherit, inherited, showSoundtrack, onChange }: {
  value: PlaybackSettings;
  inherit?: boolean;
  /** The story settings an inheriting clip currently follows. */
  inherited?: PlaybackSettings;
  showSoundtrack: boolean;
  onChange: (patch: PlaybackSettings) => void;
}) {
  return <>
    {showSoundtrack && <label className="field">
      Soundtrack
      <select value={value.soundtrack ?? (inherit ? "inherit" : "elevenlabs")} onChange={event => {
        const choice = event.target.value;
        onChange({ soundtrack: choice === "inherit" ? undefined : choice === "minimax" ? "minimax" : "elevenlabs" });
      }}>
        {inherit && <option value="inherit">{storyDefaultLabel(inherited?.soundtrack === "minimax" ? "MiniMax"
          : inherited?.soundtrack === "elevenlabs" ? "ElevenLabs" : undefined)}</option>}
        <option value="minimax">{inherit ? "MiniMax" : "Original (MiniMax)"}</option>
        <option value="elevenlabs">{inherit ? "ElevenLabs" : "ElevenLabs dialogue"}</option>
      </select>
    </label>}
    <label className="field">
      Subtitles
      <select value={value.subtitles === undefined && inherit ? "inherit" : value.subtitles === false ? "off" : "on"} onChange={event => {
        const choice = event.target.value;
        onChange({ subtitles: choice === "inherit" ? undefined : choice === "on" });
      }}>
        {inherit && <option value="inherit">{storyDefaultLabel(inherited?.subtitles === undefined ? undefined
          : inherited.subtitles ? "On" : "Off")}</option>}
        <option value="on">On</option>
        <option value="off">Off</option>
      </select>
    </label>
  </>;
}
