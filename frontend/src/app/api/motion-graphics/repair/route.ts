import { adminClient } from "@/lib/server/admin";
import { generateRemotionFiles, originalMotionAssets, summarizeMotionRenderError, zipFiles } from "@/lib/server/motion-graphics";
import { submitMotionRender, type GeneratedSourceFile } from "@/lib/server/motion-graphics-worker";
import { randomUUID } from "node:crypto";

const REPAIR_TOKEN = randomUUID();
const REPAIR_TIMEOUT = 300_000;
const context = { distinctId: "motion-repair-service", sessionId: "repair-service" };

async function handleRepair() {
  const db = adminClient();
  const toRepair = await db
    .rpc("comfyTR_claim_motion_repair", { token: REPAIR_TOKEN })
    .single();

  if (!toRepair.data) return { worked: false, reason: "No work to claim" };
  if (toRepair.error) throw new Error(`Claim failed: ${toRepair.error.message}`);

  const version = toRepair.data as Record<string, any>;
  const { id, project_id, owner_id, error, source_path, render_context } = version;

  try {
    // Fetch original source archive
    const storage = await import("@/lib/server/video-storage");
    const originalArchive = await fetch(source_path, { signal: AbortSignal.timeout(60_000) }).then(r => r.arrayBuffer()).then(Buffer.from);
    const originalAssets = originalMotionAssets(originalArchive);
    const sourceFiles = JSON.parse(source_path.includes("motion-graphics") ? (render_context?.source_files ?? "[]") : "[]") as Array<{ path: string; content: string }>;

    if (!sourceFiles.length) throw new Error("No source files in render context");

    const { data: priorFailures, error: priorFailuresError } = await db.from("comfyTR_motion_graphics_versions")
      .select("revision,error").eq("project_id", project_id).eq("owner_id", owner_id).eq("status", "failed")
      .not("error", "is", null).order("revision", { ascending: true });
    if (priorFailuresError) throw priorFailuresError;
    const previousRenderFailures = (priorFailures ?? []).map(row => ({
      revision: row.revision,
      summary: summarizeMotionRenderError(row.error),
    }));

    // Regenerate with error context
    const regenerated = await generateRemotionFiles(
      {
        ...render_context,
        instruction: render_context.instruction + `\n\nFix this error: ${error}`,
        previousFiles: sourceFiles,
        previousRenderFailures,
      },
      context as any
    );

    if (!Array.isArray(regenerated) || !regenerated.length) throw new Error("Failed to generate corrected source");

    // Preserve original assets
    const files: GeneratedSourceFile[] = [...regenerated];
    for (const asset of originalAssets) {
      files.push({ path: asset.path, content: asset.bytes.toString("base64") });
    }

    // Save corrected files
    const { bytes: archive, sha256 } = zipFiles(
      files.map(f => ({ path: f.path, bytes: Buffer.from(f.content, f.path.includes("assets/") ? "base64" : "utf8") }))
    );

    // Update repair state with corrected files
    await db.from("comfyTR_motion_graphics_versions").update({ repair_files: files, repair_state: "submitted" }).eq("id", id);

    // Reserve child version and submit
    const childRes = await db.rpc("comfyTR_reserve_motion_repair", { parent: id, token: REPAIR_TOKEN }).single();
    if (childRes.error) throw new Error(`Reserve failed: ${childRes.error.message}`);

    const child = childRes.data as Record<string, any>;
    const childId = child.id;

    // Submit corrected render
    await submitMotionRender({
      owner: owner_id,
      projectId: project_id,
      revision: child.revision,
      repairAttempt: child.repair_attempt,
      files,
      narrationPath: render_context?.narrationPath || null,
      references: render_context?.references || [],
      sceneImages: render_context?.sceneImages,
      sceneVideos: render_context?.sceneVideos,
      instruction: child.instruction,
      words: render_context?.words || [],
      plan: render_context?.plan,
      backgroundAudioEnabled: render_context?.backgroundAudioEnabled,
      backgroundAudio: render_context?.backgroundAudio,
    });

    // Mark repair as running
    await db.from("comfyTR_motion_graphics_versions").update({ repair_state: "running" }).eq("id", id);

    return { worked: true, parentId: id, childId, error: null };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    await db.from("comfyTR_motion_graphics_versions").update({ repair_state: "failed", error: `Repair failed: ${errorMsg}` }).eq("id", id);
    return { worked: false, parentId: id, error: errorMsg };
  }
}

export async function POST() {
  try {
    const result = await handleRepair();
    return Response.json({ success: true, ...result });
  } catch (error) {
    return Response.json({ success: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export const maxDuration = 300;
