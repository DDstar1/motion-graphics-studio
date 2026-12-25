import { createClient } from "@supabase/supabase-js";

const PROJECT_ID = "ba860ac6-6566-425d-9473-0b320f7a4da8";
const DIRECTOR_URL = "http://localhost:3000/api/director";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_KEY;
if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !serviceKey) throw new Error("Supabase admin configuration is missing.");

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const projectResult = await db.from("comfyTR_projects")
  .select("id,title,story,style,ratio,quality,owner_id")
  .eq("id", PROJECT_ID).single();
if (projectResult.error) throw projectResult.error;

const [clipsResult, linksResult] = await Promise.all([
  db.from("comfyTR_clips")
    .select("id,title,description,duration,reference_ids,suggested_references,status,continues_previous,technical_prompt,end_state,pending_description,requested_change,revision")
    .eq("project_id", PROJECT_ID).order("position"),
  db.from("comfyTR_project_references")
    .select("reference_image_id").eq("project_id", PROJECT_ID),
]);
if (clipsResult.error) throw clipsResult.error;
if (linksResult.error) throw linksResult.error;

const referenceIds = (linksResult.data ?? []).map((link) => link.reference_image_id);
const referencesResult = await db.from("comfyTR_reference_images")
  .select("id,name,description,bucket_id,storage_path").in("id", referenceIds);
if (referencesResult.error) throw referencesResult.error;
const references = (referencesResult.data ?? []).map((reference) => ({
  id: reference.id,
  name: reference.name,
  description: reference.description,
  url: db.storage.from(reference.bucket_id).getPublicUrl(reference.storage_path).data.publicUrl,
}));

let clips = clipsResult.data ?? [];
for (let index = 0; index < clips.length; index += 1) {
  const target = clips[index];
  if (target.status === "validated") {
    console.log(`Skipping ${target.title}: validated clips are immutable.`);
    continue;
  }
  const body = {
    action: "revise",
    clipId: target.id,
    project: {
      id: projectResult.data.id,
      title: projectResult.data.title,
      story: projectResult.data.story,
      style: projectResult.data.style,
      ratio: projectResult.data.ratio,
      quality: projectResult.data.quality,
      referenceIds,
      clips: clips.map((clip) => ({
        id: clip.id,
        title: clip.title,
        description: clip.description,
        duration: clip.duration,
        referenceIds: clip.reference_ids,
        suggestedReferences: clip.suggested_references,
        status: clip.status,
        continuesPrevious: clip.continues_previous,
        ...(clip.technical_prompt ? { technicalPrompt: clip.technical_prompt } : {}),
        ...(clip.end_state ? { endState: clip.end_state } : {}),
        ...(clip.pending_description ? { pendingDescription: clip.pending_description } : {}),
        ...(clip.requested_change ? { requestedChange: clip.requested_change } : {}),
      })),
    },
    references,
  };
  const response = await fetch(DIRECTOR_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok || !result.clips?.length)
    throw new Error(`Could not compile ${target.title}: ${result.error ?? "no prompt returned"}`);
  if (result.clips.length !== 1)
    throw new Error(`Could not compile ${target.title}: the director proposed a split instead.`);

  const compiled = result.clips[0];
  const nextRevision = Number(target.revision ?? 0) + 1;
  const update = await db.from("comfyTR_clips").update({
    technical_prompt: compiled.technicalPrompt,
    mode: compiled.mode,
    end_state: compiled.endState,
    reference_ids: target.reference_ids,
    pending_description: null,
    requested_change: null,
    continuity_stale: false,
    revision: nextRevision,
    response_id: result.responseId ?? null,
  }).eq("id", target.id).eq("project_id", PROJECT_ID);
  if (update.error) throw update.error;
  const version = await db.from("comfyTR_clip_prompt_versions").insert({
    clip_id: target.id,
    owner_id: projectResult.data.owner_id,
    version: nextRevision,
    description: target.description,
    technical_prompt: compiled.technicalPrompt,
    reference_ids: target.reference_ids,
    duration: target.duration,
    end_state: compiled.endState,
    response_id: result.responseId ?? null,
  });
  if (version.error) throw version.error;
  clips = clips.map((clip) => clip.id === target.id ? {
    ...clip,
    technical_prompt: compiled.technicalPrompt,
    end_state: compiled.endState,
    revision: nextRevision,
    pending_description: null,
    requested_change: null,
  } : clip);
  console.log(`Compiled ${index + 1}/${clips.length}: ${target.title}`);
  // The Director route enforces a ten-second per-user throttle.
  if (index < clips.length - 1) await pause(10_500);
}

console.log("Haneul prompt compilation complete.");
