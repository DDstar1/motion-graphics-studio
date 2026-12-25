import "server-only";
import { adminClient } from "./admin.ts";
import { createNarrationAudio } from "./narration-audio.ts";
import { extractNarrationPrompt } from "./narration-extraction.ts";
import { stableNarrationExtraction } from "./narration-extraction-cache.ts";
import { narrationBeats, spokenTextIdentity } from "../narration-workflow.ts";
import { spokenLines } from "../clip-dialogue.ts";
import type { DirectorInput, GeneratedClip } from "../director-contract.ts";
import type { NarratorVoice } from "../narration.ts";
import { ElevenLabsError } from "../elevenlabs.ts";
import type { AiCallContext } from "./ai-observability.ts";

export async function prepareNarrationPlan(owner: string, input: DirectorInput, consent: boolean, approvedNarration?: string, preflightOnly = false, expectedVoice?: NarratorVoice | null, observability?: AiCallContext) {
  delete input.project.narrationBeats;
  const { data: project, error } = await adminClient().from("comfyTR_projects").select("id,default_narrator_voice,project_kind,story")
    .eq("id", input.project.id).eq("owner_id", owner).maybeSingle();
  if (error) throw error;
  if (!project) throw new ElevenLabsError("Narration project not found.", 404);
  if (project.project_kind !== "narration") throw new ElevenLabsError("This project is not configured as a narration project. Refresh the page and try again.", 400);
  // The Director schema trims pasted text; compare using the same outer-whitespace
  // normalization while still rejecting any changed wording or directions.
  if (String(project.story ?? "").trim() !== input.project.story.trim()) throw new ElevenLabsError("The story changed. Save your latest prompt before planning.", 409);
  const active = await adminClient().from("comfyTR_render_jobs").select("id").eq("project_id", project.id).eq("owner_id", owner).in("status", ["submitting", "queued", "running"]).limit(1);
  if (active.error) throw active.error;
  if (active.data?.length) throw new ElevenLabsError("Wait for this project's renders to finish before recreating its plan.", 409);
  const editing = await adminClient().from("comfyTR_director_jobs").select("id").eq("project_id", project.id).eq("owner_id", owner).in("status", ["queued", "running", "needs_review"]).limit(1);
  if (editing.error) throw editing.error;
  if (editing.data?.length) throw new ElevenLabsError("Finish the current prompt update or review before recreating the plan.", 409);
  const extracted = await stableNarrationExtraction(owner, project.id, input.project.story,
    () => extractNarrationPrompt(input.project.story, observability ?? {
      distinctId: owner,
      sessionId: project.id,
      traceId: crypto.randomUUID(),
    }));
  const voice = project.default_narrator_voice as NarratorVoice | null;
  if (expectedVoice !== undefined && (voice?.engine !== expectedVoice?.engine || voice?.elevenVoiceId !== expectedVoice?.elevenVoiceId))
    throw new ElevenLabsError("The selected narrator changed. Your saved audio is safe; review the new voice before planning.", 409);
  let audio: Awaited<ReturnType<typeof createNarrationAudio>> | undefined;
  if (voice?.engine === "elevenlabs") {
    if (!consent || approvedNarration !== extracted.text) {
      const estimate = { text: extracted.text, characters: extracted.text.length,
        credits: Math.ceil((spokenTextIdentity(extracted.text).length + 500) * 2) };
      throw Object.assign(new ElevenLabsError("Review the extracted narration estimate before generating audio.", 409),
        { narrationEstimate: estimate });
    }
    if (!voice.elevenVoiceId) throw new ElevenLabsError("Choose an ElevenLabs narrator before planning.", 400);
  }
  if (preflightOnly) return;
  if (voice?.engine === "elevenlabs") {
    if (!voice.elevenVoiceId) throw new ElevenLabsError("Choose an ElevenLabs narrator before planning.", 400);
    audio = await createNarrationAudio(owner, project.id, extracted.text, voice.elevenVoiceId, input.project.story);
    input.project.narrationBeats = narrationBeats(audio.manifest.text, audio.manifest.words, audio.manifest.duration);
  }
  input.project.story = `CREATOR VISUAL / PRODUCTION DIRECTIONS (never read aloud):\n${extracted.visuals || "Develop suitable illustrative visuals for the narration."}\n\nEXACT OFF-SCREEN NARRATION (preserve every word in order):\n${extracted.text}`;
  return (clips: GeneratedClip[]) => {
    const delivered = clips.map(clip => spokenLines(clip.technicalPrompt).join(" "));
    if (spokenTextIdentity(delivered.join(" ")) !== spokenTextIdentity(extracted.text))
      throw new Error("The clip plan changed the approved narration. Your saved audio is preserved; retry planning without regenerating it.");
    if (audio) {
      const beats = input.project.narrationBeats!;
      if (beats.length !== clips.length || beats.some((beat, i) => spokenTextIdentity(delivered[i]) !== spokenTextIdentity(beat.text)))
        throw new Error("The clip plan did not match the prepared narration sections. Your saved audio can be reused on retry.");
      clips.forEach((clip, i) => {
        clip.narrationAudio = { soundId: audio!.sound.id, voiceId: audio!.manifest.voice, text: beats[i].text,
          sourceOffset: beats[i].sourceOffset, duration: beats[i].duration };
      });
    }
    return clips;
  };
}
