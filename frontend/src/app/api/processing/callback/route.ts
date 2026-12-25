import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { verifyProcessingCallback, refreshProcessing, PROCESSING_TABLE, type ProcessingRow } from "@/lib/server/video-processor";
import { applyClipNarration } from "@/lib/server/apply-narration";
export const runtime="nodejs";
export const maxDuration=30;
export async function POST(request:Request) {
  const raw=await request.text();
  if(raw.length>4096 || !verifyProcessingCallback(raw,request.headers.get("x-processor-timestamp"),request.headers.get("x-processor-signature")))
    return Response.json({error:"Unauthorized"},{status:401});
  let parsed:unknown;
  try { parsed=JSON.parse(raw); } catch { return Response.json({error:"Invalid notification"},{status:400}); }
  const input=z.object({id:z.uuid(),backendId:z.uuid()}).safeParse(parsed);
  if(!input.success) return Response.json({error:"Invalid notification"},{status:400});
  try {
    const {data,error}=await adminClient().from(PROCESSING_TABLE).select("*").eq("id",input.data.id).maybeSingle();
    if(error) throw error;
    // Deleted projects/jobs are acknowledged; their output is never applied.
    if(!data) return Response.json({accepted:true});
    if(data.backend_id && data.backend_id!==input.data.backendId) return Response.json({error:"Receipt mismatch"},{status:409});
    const job=await refreshProcessing(data as ProcessingRow);
    if(["submitting","queued","running"].includes(job.status)) return Response.json({error:"Retry notification"},{status:503});
    if(job.status==="completed" && job.clip_id) {
      const {error:notifyError}=await adminClient().from("comfyTR_clips").update({updated_at:new Date().toISOString()})
        .eq("id",job.clip_id).eq("owner_id",job.owner_id).eq("video_url",job.context.source_path);
      if(notifyError) throw notifyError;
      // Re-apply narration if the edit job didn't include it (e.g. cuts saved before narration finished).
      if(job.kind==="edit") applyClipNarration(job.owner_id,job.project_id,job.clip_id)
        .catch(err=>console.warn("Post-edit narration deferred",err));
    }
    return Response.json({accepted:true});
  } catch { return Response.json({error:"Retry notification"},{status:503}); }
}
