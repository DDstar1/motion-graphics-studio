import { z } from "zod";
import { downloadMediaBounded, uploadMediaOnce } from "@/lib/server/video-storage";
import { elevenAssetId } from "@/lib/server/elevenlabs-id";
import { elevenSkillPin } from "@/lib/server/elevenlabs-skill";
import { insertDeliveryCues } from "@/lib/elevenlabs-delivery";
import { prepareElevenDelivery } from "@/lib/server/elevenlabs-delivery";
import { ElevenLabsError } from "@/lib/elevenlabs";
import { boundedJson, elevenError, elevenOwner } from "../shared";
export const runtime = "nodejs";
export const maxDuration = 240;
const inputSchema = z.object({ projectId: z.uuid(), text: z.string().trim().min(1).max(5000) }).strict();
export async function POST(request: Request) {
  try {
    const { user, client } = await elevenOwner(request, true);
    const input = inputSchema.parse(await boundedJson(request));
    const { data: project, error } = await client.from("comfyTR_projects").select("id,story").eq("id", input.projectId).eq("owner_id", user.id).maybeSingle();
    if (error) throw error;
    if (!project) throw new ElevenLabsError("Project not found.", 404);
    const { data: clips, error: clipError } = await client.from("comfyTR_clips").select("description").eq("project_id", input.projectId).eq("owner_id", user.id).order("position").limit(50);
    if (clipError) throw clipError;
    const context = [project.story, ...(clips ?? []).map(clip => clip.description)].join("\n");
    const skill = elevenSkillPin();
    const path = `r2:audio/narration-prompts/${user.id}/${input.projectId}/${elevenAssetId(user.id, ["delivery-v4", skill.id, skill.version, input.text, context])}.json`;
    try {
      let result;
      try { result = JSON.parse(Buffer.from(await downloadMediaBounded(path, 64000)).toString("utf8")); }
      catch (error) {
        const missing = (error as { name?: string; $metadata?: { httpStatusCode?: number } });
        if (missing.name !== "NoSuchKey" && missing.$metadata?.httpStatusCode !== 404) throw error;
        const prepared = await prepareElevenDelivery(input.text, context, {
          distinctId: user.id,
          sessionId: input.projectId,
          traceId: crypto.randomUUID(),
        });
        await uploadMediaOnce(path, Buffer.from(JSON.stringify({ cues: prepared.cues, skill: prepared.skill })), "application/json");
        result = JSON.parse(Buffer.from(await downloadMediaBounded(path, 64000)).toString("utf8"));
      }
      return Response.json({ text: insertDeliveryCues(input.text, result.cues), cues: result.cues, skill }, { headers: { "Cache-Control": "private, no-store" } });
    }
    catch (error) { throw new ElevenLabsError(error instanceof Error && /^(Eleven v4|Use no more|The delivery|Leave room|The Director)/.test(error.message) ? error.message : "Delivery preparation failed. Your spoken words were kept unchanged; add cues manually or disable automatic cues.", 503); }
  } catch (error) { return elevenError(error); }
}
