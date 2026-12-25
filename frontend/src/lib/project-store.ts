import { subtitlesSchema } from "./subtitles.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CLIP_TABLE,
  PROJECT_REFERENCE_TABLE,
  PROJECT_TABLE,
  PROMPT_VERSION_TABLE,
  RENDER_JOB_TABLE,
} from "./supabase.ts";
import type { Clip, Project, ReferenceImage } from "./studio-model";
import { projectReferenceIds } from "./studio-model.ts";
import { rebindProjectReferences } from "./reference-linking.ts";
import { publicVideoForClient } from "./video-links.ts";
import { traceStudioRequest } from "./studio-performance.ts";
import { DEMO_TEMPLATE_KEY, demoStripProject } from "./demo-mode.ts";

type Row = Record<string, unknown>;
export type ProjectSummary = Pick<Project, "id" | "title" | "image" | "ratio" | "updatedAt" | "referenceIds" | "sample" | "example" | "examplePublished" | "kind"> & {
  /** Temporary Story draft; it must not appear in the saved-project list. */
  draftOnly?: boolean;
  /** A public playback URL for the first generated clip, used as the card cover. */
  coverVideoUrl?: string;
  /** True only when every planned clip has a generated video. */
  allClipsGenerated?: boolean;
  /** Active render or full-story work, including time spent waiting for a GPU. */
  generating?: boolean;
  /** Render is actively running on a GPU (not just queued or preparing). */
  activelyGenerating?: boolean;
  /** Number of planned clips, shown only for projects with clips. */
  clipCount?: number;
  /** Sum of the planned clip durations in seconds. */
  totalDuration?: number;
};

/** A processed output is usable only for the exact original it was made from. */
export function videoEditForSource(client: SupabaseClient, edit: Row | undefined | null, source: string): Clip["videoEdit"] {
  if (!edit || edit.source_path !== source) return undefined;
  return {
    revision: String(edit.revision), sourcePath: String(edit.source_path), originalDuration: Number(edit.original_duration),
    duration: Number(edit.duration), removed: edit.removed as import("./video-edits").CutRange[],
    subtitles: subtitlesSchema.safeParse(edit.subtitles).data,
    backgroundSounds: Array.isArray(edit.background_sounds) ? edit.background_sounds as import("./background-sounds").SoundPlacement[] : [],
    storagePath: String(edit.storage_path), videoUrl: publicVideoForClient(client, String(edit.storage_path)),
  };
}

export async function loadProjectSummaries(client: SupabaseClient, ownerId: string): Promise<ProjectSummary[]> {
  // The project list needs linked references and the first generated clip for its cover.
  // It deliberately does not load stories or prompt history.
  const [projectsResult, referencesResult, clipsResult, rendersResult, storyRunsResult, motionVersionsResult] = await Promise.all([
    traceStudioRequest("summaries.projects", client.from(PROJECT_TABLE)
      .select("id,title,image_url,ratio,updated_at,is_example,example_published_at,project_kind").eq("owner_id", ownerId)
      .eq("project_kind", "motion_graphics")
      .order("updated_at", { ascending: false })),
    traceStudioRequest("summaries.references", client.from(PROJECT_REFERENCE_TABLE)
      .select("project_id,reference_image_id").eq("owner_id", ownerId)),
    traceStudioRequest("summaries.clips", client.from(CLIP_TABLE)
      .select("project_id,video_url,position,duration").eq("owner_id", ownerId)
      .order("position")),
    traceStudioRequest("summaries.renders", client.from(RENDER_JOB_TABLE)
      .select("project_id,status").eq("owner_id", ownerId)
      .in("status", ["submitting", "queued", "running"])),
    traceStudioRequest("summaries.story-runs", client.from("comfyTR_story_runs")
      .select("project_id").eq("owner_id", ownerId).eq("status", "running")),
    traceStudioRequest("summaries.motion-versions", client.from("comfyTR_motion_graphics_versions")
      .select("project_id,output_path").eq("owner_id", ownerId).eq("status", "completed")
      .order("revision", { ascending: true })),
  ]);
  if (projectsResult.error) throw projectsResult.error;
  if (referencesResult.error) throw referencesResult.error;
  if (clipsResult.error) throw clipsResult.error;
  if (rendersResult.error) throw rendersResult.error;
  if (storyRunsResult.error) throw storyRunsResult.error;
  if (motionVersionsResult.error) throw motionVersionsResult.error;
  const motionCoverByProject = new Map<string, string>();
  for (const row of motionVersionsResult.data ?? []) {
    const pid = String(row.project_id);
    if (!motionCoverByProject.has(pid) && row.output_path)
      motionCoverByProject.set(pid, publicVideoForClient(client, String(row.output_path)));
  }
  const generatingIds = new Set([...rendersResult.data ?? [], ...storyRunsResult.data ?? []]
    .map(row => String(row.project_id)));
  const activelyGeneratingIds = new Set([
    ...(rendersResult.data ?? []).filter(row => (row as { status: string }).status === "running").map(row => String(row.project_id)),
    ...(storyRunsResult.data ?? []).map(row => String(row.project_id)),
  ]);
  const referenceIdsByProject = new Map<string, string[]>();
  for (const row of referencesResult.data ?? []) {
    const projectId = String(row.project_id);
    referenceIdsByProject.set(projectId, [
      ...(referenceIdsByProject.get(projectId) ?? []),
      String(row.reference_image_id),
    ]);
  }
  const clipStatsByProject = new Map<string, { total: number; totalDuration: number; generated: number; firstVideoPath?: string }>();
  for (const row of clipsResult.data ?? []) {
    const projectId = String(row.project_id);
    const current = clipStatsByProject.get(projectId) ?? { total: 0, totalDuration: 0, generated: 0 };
    const duration = Number(row.duration);
    const path = typeof row.video_url === "string" ? row.video_url : "";
    current.total += 1;
    if (Number.isFinite(duration) && duration > 0) current.totalDuration += duration;
    if (path) {
      current.generated += 1;
      current.firstVideoPath ??= path;
    }
    clipStatsByProject.set(projectId, current);
  }
  return (projectsResult.data ?? []).map((row) => {
    const clipStats = clipStatsByProject.get(String(row.id));
    const videoPath = clipStats?.firstVideoPath;
    const coverVideoUrl = videoPath ? publicVideoForClient(client, videoPath) : (motionCoverByProject.get(String(row.id)) ?? "");
    return {
      id: row.id,
      title: row.title,
      image: row.image_url ?? "",
      ratio: row.ratio,
      kind: (row.project_kind as Project["kind"]) ?? "scene",
      updatedAt: row.updated_at,
      referenceIds: referenceIdsByProject.get(String(row.id)) ?? [],
      example: Boolean(row.is_example),
      examplePublished: Boolean(row.example_published_at),
      allClipsGenerated: Boolean(clipStats && clipStats.total > 0 && clipStats.generated === clipStats.total),
      generating: generatingIds.has(String(row.id)),
      activelyGenerating: activelyGeneratingIds.has(String(row.id)),
      ...(clipStats && clipStats.total > 0 ? { clipCount: clipStats.total, totalDuration: clipStats.totalDuration } : {}),
      ...(coverVideoUrl ? { coverVideoUrl } : {}),
    };
  });
}

export async function loadAccountProject(
  client: SupabaseClient,
  ownerId: string,
  projectId: string,
): Promise<Project[]> {
  const [projectsResult, clipsResult, refsResult, assetsResult, editsResult] =
    await Promise.all([
      traceStudioRequest("project.row", client
        .from(PROJECT_TABLE)
        .select("*")
        .eq("owner_id", ownerId)
        .eq("id", projectId)
        .order("updated_at", { ascending: false })),
      traceStudioRequest("project.clips", client
        .from(CLIP_TABLE)
        .select("*")
        .eq("owner_id", ownerId)
        .eq("project_id", projectId)
        .order("position")),
      traceStudioRequest("project.references", client
        .from(PROJECT_REFERENCE_TABLE)
        .select("project_id,reference_image_id,mention_name")
        .eq("owner_id", ownerId).eq("project_id", projectId)),
      traceStudioRequest("project.assets", client.from("comfyTR_clip_video_assets").select("id,clip_id,storage_path")
        .eq("owner_id", ownerId).eq("project_id", projectId).eq("state", "active")),
      traceStudioRequest("project.edits", client.from("comfyTR_clip_video_edits").select("*")
        .eq("owner_id", ownerId).eq("project_id", projectId)),
    ]);
  for (const result of [projectsResult, clipsResult, refsResult, assetsResult, editsResult])
    if (result.error) throw result.error;

  const assetsByClip = new Map<string, { id: string; clip_id: string; storage_path: string }>((assetsResult.data ?? []).map((asset: { id: string; clip_id: string; storage_path: string }) => [String(asset.clip_id), { id: String(asset.id), clip_id: String(asset.clip_id), storage_path: String(asset.storage_path) }]));
  const clipsByProject = new Map<string, Clip[]>();
  const editsByClip = new Map<string, Row>((editsResult.data ?? []).map((edit: Row) => [String(edit.clip_id), edit]));
  for (const row of (clipsResult.data ?? []) as Row[]) {
    const asset = assetsByClip.get(String(row.id));
    const isVolumeAsset = asset?.storage_path.startsWith("comfytr-cache/") ?? false;
    const videoStoragePath = row.video_url ? String(row.video_url) : asset?.storage_path ?? "";
    const publicVideo = videoStoragePath && !isVolumeAsset
      ? publicVideoForClient(client, videoStoragePath)
      : null;
    const clip: Clip = {
      id: String(row.id),
      title: String(row.title),
      narrationText: typeof row.narration_text === "string" ? row.narration_text : undefined,
      narratorVoice: row.narrator_voice as Clip["narratorVoice"],
      description: String(row.description ?? ""),
      duration: Number(row.duration),
      quality: row.quality === "draft" || row.quality === "high" ? row.quality : "standard",
      renderProfile: row.render_profile === "enhanced" ? "enhanced" : "standard",
      soundtrackOverride: row.soundtrack_override === "minimax" || row.soundtrack_override === "elevenlabs" ? row.soundtrack_override : undefined,
      subtitlesOverride: typeof row.subtitles_override === "boolean" ? row.subtitles_override : undefined,
      generationSpeed: row.generation_speed === "fast" || row.generation_speed === "slow" ? row.generation_speed : undefined,
      referenceIds: (row.reference_ids as string[]) ?? [],
      suggestedReferences: (row.suggested_references as Clip["suggestedReferences"]) ?? [],
      status: row.status as Clip["status"],
      image: String(row.image_url ?? ""),
      // Rows written before chains existed have no value; those clips continue
      // the previous one, which is how the project already behaved.
      continuesPrevious: row.continues_previous !== false,
      ...(videoStoragePath ? { videoStoragePath } : {}),
      ...(isVolumeAsset && asset ? { videoAssetId: asset.id } : {}),
      ...(publicVideo
        ? { videoUrl: publicVideo }
        : {}),
      ...(row.requested_change
        ? { requestedChange: String(row.requested_change) }
        : {}),
      ...(row.pending_description
        ? { pendingDescription: String(row.pending_description) }
        : {}),
      ...(row.technical_prompt
        ? { technicalPrompt: String(row.technical_prompt) }
        : {}),
      ...(row.voice_mode === "dialogue" || row.voice_mode === "narration" || row.voice_mode === "mixed"
        ? { voiceMode: row.voice_mode }
        : {}),
      ...(row.mode ? { mode: row.mode as Clip["mode"] } : {}),
      ...(row.end_state ? { endState: String(row.end_state) } : {}),
      continuityStale: Boolean(row.continuity_stale),
      revision: Number(row.revision ?? 0),
      ...(row.response_id ? { responseId: String(row.response_id) } : {}),

    };
    const edit = editsByClip.get(clip.id);
    clip.videoEdit = videoEditForSource(client, edit, videoStoragePath);
    const projectId = String(row.project_id);
    clipsByProject.set(projectId, [
      ...(clipsByProject.get(projectId) ?? []),
      clip,
    ]);
  }
  const refsByProject = new Map<string, string[]>();
  const mentionNamesByProject = new Map<string, Record<string, string>>();
  for (const row of (refsResult.data ?? []) as Row[]) {
    const projectId = String(row.project_id);
    refsByProject.set(projectId, [
      ...(refsByProject.get(projectId) ?? []),
      String(row.reference_image_id),
    ]);
    if (row.mention_name) {
      const existing = mentionNamesByProject.get(projectId) ?? {};
      existing[String(row.reference_image_id)] = String(row.mention_name);
      mentionNamesByProject.set(projectId, existing);
    }
  }
  return (((projectsResult.data ?? []) as Row[]).map((row) => ({
    id: String(row.id),
    title: String(row.title),
    story: String(row.story ?? ""),
    kind: (row.project_kind as Project["kind"]) ?? "scene",
    defaultNarratorVoice: row.default_narrator_voice as Project["defaultNarratorVoice"],
    ratio: row.ratio as Project["ratio"],
    quality: (row.quality as Project["quality"]) ?? "standard",
    defaultSubtitles: row.default_subtitles !== false,
    defaultSoundtrack: row.default_soundtrack === "minimax" || row.default_soundtrack === "elevenlabs" ? row.default_soundtrack : undefined,
    mergeClipNumbers: row.merge_clip_numbers !== false,
    playbackSubtitles: typeof row.playback_subtitles === "boolean" ? row.playback_subtitles : undefined,
    generationSpeed: row.generation_speed === "fast" ? "fast" : "slow",
    firstRenderStartedAt: typeof row.first_render_started_at === "string" ? row.first_render_started_at : undefined,
    motionAdapter: row.motion_adapter === "natural" ? "natural" : "none",
    samplingPreset: row.sampling_preset === "ref2va-turbo-8step" ? "ref2va-turbo-8step" : row.sampling_preset === "baseline" ? "baseline" : "ref2va-16step",
    style: String(row.style ?? "Cinematic"),
    image: String(row.image_url ?? ""),
    referenceIds: refsByProject.get(String(row.id)) ?? [],
    referenceMentionNames: mentionNamesByProject.get(String(row.id)),
    clips: clipsByProject.get(String(row.id)) ?? [],
    updatedAt: String(row.updated_at ?? row.created_at),
    example: Boolean(row.is_example),
    examplePublished: Boolean(row.example_published_at),
    demo: row.example_template_key === DEMO_TEMPLATE_KEY,
  })) as Project[]).map(demoStripProject);
}

/** Load only the requested clip's archive when a revision needs it. */
export async function loadClipPromptHistory(client: SupabaseClient, ownerId: string, clipId: string): Promise<NonNullable<Clip["promptHistory"]>> {
  const { data, error } = await client.from(PROMPT_VERSION_TABLE)
    .select("description,technical_prompt,reference_ids,duration,end_state,created_at")
    .eq("owner_id", ownerId).eq("clip_id", clipId).order("version");
  if (error) throw error;
  return (data ?? []).map(v => ({
    description: String(v.description), technicalPrompt: String(v.technical_prompt),
    referenceIds: (v.reference_ids as string[]) ?? [], duration: Number(v.duration),
    ...(v.end_state ? { endState: String(v.end_state) } : {}), savedAt: String(v.created_at),
  }));
}

const PROJECT_UNAVAILABLE = "This project is no longer available. It may have been deleted in another tab.";

export async function saveAccountProject(
  client: SupabaseClient,
  ownerId: string,
  project: Project,
  references: ReferenceImage[],
  previous?: Project,
) {
  if (project.sample) return;
  project = rebindProjectReferences(project, references);
  const isExampleCopy = Boolean(project.example && !project.examplePublished);
  if (isExampleCopy) {
    const { data } = await client.auth.getSession();
    if (!data.session) throw new Error("Sign in to edit this example.");
    const claim = await fetch("/api/showcase/claim", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${data.session.access_token}`,
      },
      body: JSON.stringify({ projectId: project.id }),
    });
    const claimed = await claim.json();
    if (!claim.ok) throw new Error(claimed.error ?? "This example could not be moved to your projects.");
    if (claimed.claimed) project.example = false;
  }
  const existingProject = await client
    .from(PROJECT_TABLE)
    .select("id,default_narrator_voice")
    .eq("id", project.id)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (existingProject.error) throw existingProject.error;
  if (previous && !existingProject.data) throw new Error(PROJECT_UNAVAILABLE);
  const narrator = narratorVoiceWrite(previous?.defaultNarratorVoice, project.defaultNarratorVoice,
    existingProject.data ? existingProject.data.default_narrator_voice ?? null : undefined, Boolean(previous));
  if (narrator === "conflict") throw new Error(NARRATOR_CONFLICT_MESSAGE);
  // A returning tab must load the server-owned plan before saving its old clip list.
  const completedPlan = await client.from("comfyTR_planning_jobs").select("updated_at")
    .eq("project_id", project.id).eq("owner_id", ownerId).eq("status", "completed")
    .order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (completedPlan.error) throw completedPlan.error;
  if (completedPlan.data && Date.parse(previous?.updatedAt ?? project.updatedAt) < Date.parse(completedPlan.data.updated_at))
    throw new Error("A new clip plan finished in the background. Refresh the project before saving further changes.");
  const projectValues = {
    title: project.title,
    story: project.story,
    ...(project.kind ? { project_kind: project.kind } : {}),
    // Only a voice this page changed is written; an older page cannot clear a newer one.
    ...(narrator === "write" ? { default_narrator_voice: project.defaultNarratorVoice ?? null } : {}),
    ratio: project.ratio,
    quality: project.quality ?? "standard",
    ...(project.generationSpeed !== undefined ? { generation_speed: project.generationSpeed } : {}),
    ...(!previous || previous.defaultSubtitles !== project.defaultSubtitles
      ? { default_subtitles: project.defaultSubtitles ?? true } : {}),
    ...(!previous || previous.defaultSoundtrack !== project.defaultSoundtrack
      ? { default_soundtrack: project.defaultSoundtrack ?? null } : {}),
    // Sent only when changed, so a save before this column exists keeps working.
    ...(previous && (previous.mergeClipNumbers !== false) !== (project.mergeClipNumbers !== false)
      ? { merge_clip_numbers: project.mergeClipNumbers !== false } : {}),
    ...(!previous || previous.playbackSubtitles !== project.playbackSubtitles
      ? { playback_subtitles: project.playbackSubtitles ?? null } : {}),
    // Older open pages omit this field; preserve the project's saved trial.
    ...(project.motionAdapter ? { motion_adapter: project.motionAdapter } : {}),
    ...(project.samplingPreset ? { sampling_preset: project.samplingPreset } : {}),
    style: project.style,
    image_url: project.image,
    updated_at: project.updatedAt,
  };
  const projectResult = existingProject.data
    ? await client.from(PROJECT_TABLE).update(projectValues).eq("id", project.id)
        .eq("owner_id", ownerId).select("id").maybeSingle()
    : await client.from(PROJECT_TABLE).insert({
        id: project.id,
        owner_id: ownerId,
        is_example: project.example ?? false,
        ...projectValues,
      });
  if (projectResult.error) throw projectResult.error;
  if (existingProject.data && !projectResult.data) throw new Error(PROJECT_UNAVAILABLE);

  const existingClips = await client
    .from(CLIP_TABLE)
    .select("id,revision,status,video_url")
    .eq("project_id", project.id);
  if (existingClips.error) throw existingClips.error;
  const existingClipIds = new Set(
    (existingClips.data ?? []).map((row) => String(row.id)),
  );
  const revisions = new Map((existingClips.data ?? []).map(row => [String(row.id), Number(row.revision ?? 0)]));
  const savedRows = new Map((existingClips.data ?? []).map(row => [String(row.id), row]));
  const jobs = await client.from("comfyTR_director_jobs").select("clip_id")
    .eq("project_id", project.id).in("status", ["queued", "running"]);
  if (jobs.error) throw jobs.error;
  const compiling = new Set((jobs.data ?? []).map(row => String(row.clip_id)));

  // Delete removed rows before compacting positions. Otherwise deleting a
  // middle clip (for example position 2) and moving the next clip into that
  // position violates the project's unique position constraint during save.
  const retained = new Set(project.clips.map((clip) => clip.id));
  const knownClipIds = previous ? new Set(previous.clips.map(clip => clip.id)) : null;
  if (knownClipIds && (existingClips.data ?? []).some(row => !knownClipIds.has(row.id) && !retained.has(row.id)))
    throw new Error("New clips were saved in the background. Refresh this project before saving changes.");
  const removed = (existingClips.data ?? [])
    .map((row) => row.id)
    .filter((id) => !retained.has(id));
  if (removed.length) {
    const deleted = await client.from(CLIP_TABLE).delete().in("id", removed);
    if (deleted.error) throw deleted.error;
  }

  if (project.clips.length) {
    const previousClips = new Map(previous?.clips.map(clip => [clip.id, clip]));
    const clipValues = project.clips.map((clip, position) => ({
      clip,
      values: {
        position,
        title: clip.title,
        description: clip.description,
        // Narration audio is written by the server when a voice is chosen. Send these
        // only when this page changed them, so an older page cannot erase it.
        ...(clip.narrationText !== undefined && (!previousClips.has(clip.id) || !existingClipIds.has(clip.id)
          || previousClips.get(clip.id)?.narrationText !== clip.narrationText) ? { narration_text: clip.narrationText } : {}),
        ...(clip.narratorVoice !== undefined && (!previousClips.has(clip.id) || !existingClipIds.has(clip.id)
          || !sameJson(previousClips.get(clip.id)?.narratorVoice, clip.narratorVoice)) ? { narrator_voice: clip.narratorVoice } : {}),
        duration: clip.duration,
        quality: clip.quality ?? "standard",
        render_profile: clip.renderProfile ?? "standard",
        ...(previousClips.get(clip.id)?.generationSpeed !== clip.generationSpeed || !existingClipIds.has(clip.id)
          ? { generation_speed: clip.generationSpeed ?? null } : {}),
        ...(previousClips.get(clip.id)?.soundtrackOverride !== clip.soundtrackOverride || !existingClipIds.has(clip.id)
          ? { soundtrack_override: clip.soundtrackOverride ?? null } : {}),
        ...(previousClips.get(clip.id)?.subtitlesOverride !== clip.subtitlesOverride || !existingClipIds.has(clip.id)
          ? { subtitles_override: clip.subtitlesOverride ?? null } : {}),
        reference_ids: clip.referenceIds,
        // A render/status save from another tab must not restore suggestions
        // removed elsewhere. Only explicit changes send this field again.
        ...(!previousClips.has(clip.id) || JSON.stringify(clip.suggestedReferences ?? []) !== JSON.stringify(previousClips.get(clip.id)?.suggestedReferences ?? [])
          ? { suggested_references: clip.suggestedReferences ?? [] } : {}),
        status: clip.status,
        image_url: clip.image,
        // Only a video this tab changed is written. A tab opened before a render
        // finished still holds the old path; writing it would replace the new
        // video and the database trigger would delete the clip's edits,
        // including its ElevenLabs dialogue.
        ...(pageChangedVideo(previousClips.get(clip.id), clip, existingClipIds.has(clip.id))
          ? { video_url: clip.videoStoragePath ?? null } : {}),
        requested_change: clip.requestedChange ?? null,
        pending_description: clip.pendingDescription ?? null,
        technical_prompt: clip.technicalPrompt ?? null,
        voice_mode: clip.voiceMode ?? null,
        mode: clip.mode ?? null,
        end_state: clip.endState ?? null,
        continues_previous: clip.continuesPrevious !== false,
        continuity_stale: clip.continuityStale ?? false,
        revision: clip.revision ?? 0,
        response_id: clip.responseId ?? null,
      },
    }));
    const newClips = clipValues
      .filter(({ clip }) => !existingClipIds.has(clip.id))
      .map(({ clip, values }) => ({
        id: clip.id,
        project_id: project.id,
        owner_id: ownerId,
        ...values,
      }));
    if (newClips.length) {
      const inserted = await client.from(CLIP_TABLE).insert(newClips);
      if (inserted.error) throw inserted.error;
    }
    for (const { clip, values } of clipValues) {
      if (!existingClipIds.has(clip.id)) continue;
      // Never write a stale browser snapshot over a newer server compilation.
      if (compiling.has(clip.id) || (clip.revision ?? 0) < (revisions.get(clip.id) ?? 0)) {
        if (previous && "suggested_references" in values)
          throw new Error("This clip changed while its reference suggestions were saving. Reload the project and retry the reference change.");
        continue;
      }
      // Finishing a render validates the clip on the server without changing its
      // revision. A page that loaded before then still holds "draft" with the
      // same video; saving that must not un-validate the finished clip. Edits
      // that need a new render clear the video, so they still reset the status.
      const saved = savedRows.get(clip.id);
      const sentVideo = "video_url" in values ? values.video_url ?? null
        : typeof saved?.video_url === "string" ? saved.video_url : null;
      const update = keepServerValidation(saved, { status: values.status, video_url: sentVideo,
        promptDirty: Boolean(values.continuity_stale || values.pending_description || values.requested_change) })
        ? { ...values, status: "validated" as const } : values;
      const updated = await client
        .from(CLIP_TABLE)
        .update(update)
        .eq("id", clip.id)
        .eq("project_id", project.id)
        .eq("revision", revisions.get(clip.id) ?? 0)
        .select("id");
      if (updated.error) throw updated.error;
      if (previous && "suggested_references" in values && !updated.data?.length)
        throw new Error("This clip changed while its reference suggestions were saving. Reload the project and retry the reference change.");
    }
  }

  // Sync by difference. Deleting every link and re-inserting meant a save that
  // carried an empty selection wiped the rows and put nothing back, so an
  // unrelated save could destroy a project's references.
  const existingRefs = await client
    .from(PROJECT_REFERENCE_TABLE)
    .select("reference_image_id")
    .eq("project_id", project.id)
    .eq("owner_id", ownerId);
  if (existingRefs.error) throw existingRefs.error;
  const linkedIds = new Set(
    (existingRefs.data ?? []).map((row) => String(row.reference_image_id)),
  );
  const wantedIds = projectReferenceIds(project);
  const wanted = new Set(wantedIds);
  const droppedIds = [...linkedIds].filter((id) => !wanted.has(id));
  const addedIds = wantedIds.filter((id) => !linkedIds.has(id));
  if (droppedIds.length) {
    const dropped = await client
      .from(PROJECT_REFERENCE_TABLE)
      .delete()
      .eq("project_id", project.id)
      .in("reference_image_id", droppedIds);
    if (dropped.error) throw dropped.error;
  }
  if (addedIds.length) {
    const names = new Map(
      references.map((reference) => [reference.id, reference.name]),
    );
    const linked = await client.from(PROJECT_REFERENCE_TABLE).upsert(
      addedIds.map((referenceId) => ({
        project_id: project.id,
        reference_image_id: referenceId,
        owner_id: ownerId,
        mention_name: names.get(referenceId) ?? referenceId,
      })),
      { onConflict: "project_id,reference_image_id", ignoreDuplicates: true },
    );
    if (linked.error?.code === "23503" && linked.error.message.includes("comfyTR_project_references_project_id_owner_id_fkey"))
      throw new Error(PROJECT_UNAVAILABLE);
    if (linked.error) throw linked.error;
  }

  const promptRows = project.clips.flatMap((clip) =>
    (clip.promptHistory ?? []).map((version, index) => ({
      clip_id: clip.id,
      owner_id: ownerId,
      version: index + 1,
      description: version.description,
      technical_prompt: version.technicalPrompt,
      reference_ids: version.referenceIds,
      duration: version.duration,
      end_state: version.endState ?? null,
      response_id: clip.responseId ?? null,
      created_at: version.savedAt,
    })),
  );
  if (promptRows.length) {
    const versions = await client
      .from(PROMPT_VERSION_TABLE)
      .upsert(promptRows, {
        onConflict: "clip_id,version",
        ignoreDuplicates: true,
      });
    if (versions.error) throw versions.error;
  }
}

/** True when this tab changed a saved clip's video since it last loaded or saved it. */
export const NARRATOR_CONFLICT_MESSAGE = "The narrator voice was changed somewhere else. Reload this project to see the latest version before changing it again.";

function sameJson(a: unknown, b: unknown) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * Whether a save writes the project's narrator voice. "skip" when this page did not
 * change it, so a page holding an older copy cannot overwrite a newer voice.
 * "conflict" when this page changed it but the saved voice also changed since the
 * page loaded. An old page cleared a customer's ElevenLabs voice this way (2026-12-18).
 * `saved` is undefined for a project not yet in the database.
 */
export function narratorVoiceWrite(previous: unknown, next: unknown, saved: unknown, hasBaseline: boolean): "write" | "skip" | "conflict" {
  if (next === undefined) return "skip";
  if (!hasBaseline || saved === undefined) return "write";
  if (sameJson(previous, next)) return "skip";
  return sameJson(saved, previous) || sameJson(saved, next) ? "write" : "conflict";
}

export function pageChangedVideo(
  previous: { videoStoragePath?: string } | undefined,
  clip: { videoStoragePath?: string },
  savedBefore: boolean,
) {
  if (!savedBefore || !previous) return true;
  return (previous.videoStoragePath || null) !== (clip.videoStoragePath || null);
}

/** True when a save would only downgrade a validated clip while keeping its video. */
export function keepServerValidation(
  saved: { status?: unknown; video_url?: unknown } | undefined,
  values: { status: string; video_url: string | null; promptDirty?: boolean },
) {
  return !values.promptDirty && saved?.status === "validated" && values.status !== "validated"
    && typeof saved.video_url === "string" && saved.video_url.length > 0
    && values.video_url === saved.video_url;
}
