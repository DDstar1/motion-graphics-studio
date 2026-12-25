import "server-only";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { adminClient } from "./admin.ts";
import { copyProcessingOutput, processingObject, deleteMedia } from "./video-storage.ts";
import { normalizeSoundPlacements, type SoundPlacement } from "../background-sounds.ts";
import type { CutRange } from "../video-edits.ts";
import type { Subtitles } from "../subtitles.ts";

export const PROCESSING_TABLE = "comfyTR_processing_jobs";
export function processorEnabled() { return process.env.VIDEO_PROCESSING_ENABLED === "true"; }
function configuration() {
  const url = new URL(process.env.VIDEO_PROCESSING_URL ?? "https://unconfigured.invalid");
  const key = process.env.VIDEO_PROCESSING_API_KEY ?? "";
  if (!processorEnabled() || url.protocol !== "https:" || url.username || url.password || key.length < 32
      || url.hostname === "unconfigured.invalid") throw new Error("Video processing is temporarily unavailable.");
  return { url: url.origin, key };
}
const receiptSchema = z.object({ id: z.uuid(), status: z.enum(["queued", "running", "completed", "failed", "cancelled"]),
  progress: z.string(), result: z.object({ key: z.string(), bytes: z.number().int().positive().max(256*1024*1024),
    duration: z.number().finite().min(.1).max(600), original_duration: z.number().finite().min(.1).max(600).optional(),
    removed: z.array(z.object({start:z.number(),end:z.number()})).optional(), content_type:z.string(), source_keys:z.array(z.string()) }).nullable() });
export type ProcessingRow = { id:string; owner_id:string; project_id:string; clip_id:string|null; kind:"edit"|"merge";
  request_key:string; payload:Record<string, unknown>; context:Record<string, unknown>; backend_id:string|null;
  status:string; cancel_pending?:boolean; result:Record<string, unknown>|null; error:string|null;
  /** Live processor step label from the last status read; not stored. */
  progress?:string };
/** Percent from a processor label such as "processing:42"; "uploading" is near done. */
export function processingPercent(label:string|undefined):number|null {
  if (label === "uploading") return 99;
  const match = /^processing:(\d{1,2})$/.exec(label ?? "");
  return match ? Number(match[1]) : null;
}
const pending = new Set(["submitting", "queued", "running"]);
export function processingPending(row: ProcessingRow) { return pending.has(row.status); }

async function backend(path:string, method="GET", payload?:unknown, idempotency?:string) {
  const cfg = configuration();
  const response = await fetch(cfg.url+path, { method, redirect:"error", cache:"no-store", signal:AbortSignal.timeout(8000),
    headers:{Authorization:`Bearer ${cfg.key}`,"Content-Type":"application/json",...(idempotency?{"Idempotency-Key":idempotency}:{})},
    ...(payload ? {body:JSON.stringify(payload)} : {}) });
  if (!response.ok) throw new Error(`PROCESSOR_HTTP_${response.status}`);
  return response.json();
}
export async function processingSource(path:string, owner:string, project:string) {
  if (!path.startsWith(`r2:videos/${owner}/${project}/`) && !path.startsWith(`r2:audio/background-sounds/${owner}/`))
    throw new Error("The processing source does not belong to this project.");
  const source = await processingObject(path);
  if (source.bytes > (source.key.startsWith("audio/") ? 25 : 256)*1024*1024) throw new Error("Processing input exceeds its size limit.");
  return {key:source.key,etag:source.etag};
}

/** Record intent before sending. Lost responses are retried with exactly the same backend idempotency key. */
export async function enqueueProcessing(owner:string, project:string, clip:string|null, kind:"edit"|"merge",
  payload:Record<string, unknown>, context:Record<string, unknown>) {
  configuration();
  const db = adminClient(), id = randomUUID();
  const requestKey = createHash("sha256").update(JSON.stringify([kind,project,clip,payload,context])).digest("hex");
  const path = kind === "edit" ? `r2:videos/${owner}/${project}/edits/${clip}/${Date.now()}-${id}.mp4` : String(context.storage_path);
  const {error} = await db.from(PROCESSING_TABLE).upsert({id,owner_id:owner,project_id:project,clip_id:clip,kind,
    request_key:requestKey,payload:{...payload,owner_id:owner,project_id:project,clip_id:clip,delivery_id:id},
    context:{...context,revision:id,storage_path:path},status:"submitting"}, {onConflict:"owner_id,request_key",ignoreDuplicates:true});
  if (error) throw error;
  const {data,error:readError} = await db.from(PROCESSING_TABLE).select("*").eq("owner_id",owner).eq("request_key",requestKey).single();
  if (readError) throw readError;
  return refreshProcessing(data as ProcessingRow);
}
export async function ownedProcessing(id:string, owner:string) {
  const {data,error} = await adminClient().from(PROCESSING_TABLE).select("*").eq("id",id).eq("owner_id",owner).maybeSingle();
  if (error) throw error;
  return data ? refreshProcessing(data as ProcessingRow) : null;
}
export async function refreshProcessing(row:ProcessingRow):Promise<ProcessingRow> {
  if (!processingPending(row)) return row;
  const db = adminClient();
  let receipt:z.infer<typeof receiptSchema>;
  try {
    receipt = receiptSchema.parse(await (row.backend_id
      ? backend(`/v1/jobs/${row.backend_id}?owner_id=${row.owner_id}`)
      : backend("/v1/jobs","POST",row.payload,row.id)));
  } catch (error) {
    // Queue pressure, network loss and backend outages keep the existing durable intent. Never execute locally.
    if (error instanceof Error && /^PROCESSOR_HTTP_(409|413|422|404)$/.test(error.message)) {
      const {error:failed} = await db.from(PROCESSING_TABLE).update({status:"failed",error:"The processor could not accept this request.",updated_at:new Date().toISOString()})
        .eq("id",row.id).in("status",[...pending]);
      if (failed) throw failed;
      return {...row,status:"failed",error:"The processor could not accept this request."};
    }
    console.warn("Processing reconciliation deferred",{id:row.id});
    return row;
  }
  if (row.backend_id && receipt.id !== row.backend_id) throw new Error("Processing receipt mismatch.");
  const {error:identityError} = await db.from(PROCESSING_TABLE).update({backend_id:receipt.id,updated_at:new Date().toISOString()})
    .eq("id",row.id).is("backend_id",null);
  if (identityError) throw identityError;
  row = {...row,backend_id:receipt.id};
  if (receipt.status === "completed") {
    const result = receipt.result;
    const expected = (row.payload.sources as {key:string}[]).map(s=>s.key);
    if (!result || JSON.stringify(result.source_keys)!==JSON.stringify(expected)
      || !result.key.startsWith(`videos/${row.owner_id}/${row.project_id}/processing/${receipt.id}/`)
      || !/^[a-f0-9-]+\.mp4$/.test(result.key.split("/").at(-1)!) || result.content_type !== "video/mp4")
      throw new Error("Invalid processing result.");
    if (row.kind === "edit") {
      if (!result.original_duration || !result.removed) throw new Error("Incomplete edit result.");
      normalizeSoundPlacements((row.context.background_sounds ?? []) as SoundPlacement[],result.duration);
    }
    await copyProcessingOutput(`r2:${result.key}`,String(row.context.storage_path),result.bytes);
    const {error:finishError} = await db.rpc("comfyTR_finish_processing",{p_id:row.id,p_result:result});
    if (finishError) throw finishError;
    const {data,error} = await db.from(PROCESSING_TABLE).select("*").eq("id",row.id).single();
    if (error) throw error;
    await deleteMedia([`r2:${result.key}`, ...(data.status==="stale"?[String(row.context.storage_path)]:[])]).catch(()=>console.warn("Processing output cleanup deferred",{id:row.id}));
    return data as ProcessingRow;
  }
  const status = receipt.status;
  const error = status === "failed" ? "Media processing failed. Check the source and timing, then try a new edit." : null;
  const {data,error:updateError} = await db.from(PROCESSING_TABLE).update({status,error,updated_at:new Date().toISOString()})
    .eq("id",row.id).in("status",[...pending]).select("*").maybeSingle();
  if (updateError) throw updateError;
  if (data) return {...data, progress:receipt.progress} as ProcessingRow;
  const {data:latest,error:latestError} = await db.from(PROCESSING_TABLE).select("*").eq("id",row.id).single();
  if (latestError) throw latestError;
  return {...latest, progress:receipt.progress} as ProcessingRow;
}
export async function cancelProcessing(row:ProcessingRow):Promise<ProcessingRow> {
  const {data,error} = await adminClient().from(PROCESSING_TABLE).update({status:"cancelled",cancel_pending:true,updated_at:new Date().toISOString()})
    .eq("id",row.id).in("status",[...pending]).select("*").maybeSingle();
  if (error) throw error;
  // Resolve uncertain submission using the same idempotency key before cancelling it.
  if (data || row.cancel_pending) {
    try {
      const id = row.backend_id ?? receiptSchema.parse(await backend("/v1/jobs","POST",row.payload,row.id)).id;
      await backend(`/v1/jobs/${id}?owner_id=${row.owner_id}`,"DELETE");
      const {error:cancelError}=await adminClient().from(PROCESSING_TABLE).update({cancel_pending:false,backend_id:id}).eq("id",row.id);
      if(cancelError) throw cancelError;
    } catch { console.warn("Processor cancellation deferred",{id:row.id}); }
  }
  return (data ?? row) as ProcessingRow;
}
export function verifyProcessingCallback(body:string, timestamp:string|null, signature:string|null) {
  const secret = process.env.VIDEO_PROCESSING_CALLBACK_SECRET ?? "";
  if (secret.length<32 || !timestamp || !/^\d{10}$/.test(timestamp) || Math.abs(Date.now()/1000-Number(timestamp))>300
      || !signature || !/^[a-f0-9]{64}$/.test(signature)) return false;
  const expected = createHmac("sha256",secret).update(timestamp+"."+body).digest();
  return timingSafeEqual(expected,Buffer.from(signature,"hex"));
}

/** Caption IDs belong to website editing state; the processor accepts timing and wording only. */
export function processingSubtitles(subtitles:Subtitles) {
  return {...subtitles,cues:subtitles.cues.map(({text,start,end})=>({text,start,end}))};
}
export async function queueClipEdit(input:{owner:string;project:string;clip:string;source:string;expected:string|null;
  removed:CutRange[];placements:SoundPlacement[];sounds:{id:string;storage_path:string;duration:number}[];
  mute:boolean;muteRanges?:CutRange[];subtitles?:Subtitles;trimTo?:number;intentId?:string;followupSubtitles?:boolean}) {
  const sources = [await processingSource(input.source,input.owner,input.project)];
  const soundSources = new Map<string,{key:string;etag:string}>();
  for (const sound of input.sounds) soundSources.set(sound.id,await processingSource(sound.storage_path,input.owner,input.project));
  return enqueueProcessing(input.owner,input.project,input.clip,"edit",{operation:"edit",sources,removed:input.removed,
    sounds:input.placements.map(p=>({source:soundSources.get(p.soundId),start:p.start,source_offset:p.sourceOffset,
      duration:p.duration,volume:p.volume,fade_in:p.fadeIn,fade_out:p.fadeOut})),mute_original:input.mute,
    ...(input.muteRanges?.length ? { mute_ranges: input.muteRanges } : {}),
    ...(input.subtitles?{subtitles:processingSubtitles(input.subtitles)}:{}),...(input.trimTo?{trim_to:input.trimTo}:{})},
    {source_path:input.source,expected_revision:input.expected,background_sounds:input.placements,
      subtitles:input.subtitles??null,...(input.intentId?{intent_id:input.intentId}:{}),followup_subtitles:input.followupSubtitles??false});
}

/** Called by the VPS once per minute; bounded retries of uncertain submissions and cancellations. */
export async function reconcileProcessing() {
  const {data,error}=await adminClient().from(PROCESSING_TABLE).select("*")
    .or("and(backend_id.is.null,status.eq.submitting),cancel_pending.eq.true")
    .order("updated_at").limit(3);
  if(error) throw error;
  for(const job of (data??[]) as ProcessingRow[]) {
    if(job.cancel_pending) await cancelProcessing(job);
    else await refreshProcessing(job);
  }
  return data?.length??0;
}
