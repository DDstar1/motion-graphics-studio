import { requestOrigin } from "@/lib/request-origin";
import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { ownedProcessing, cancelProcessing } from "@/lib/server/video-processor";
import { publicVideoUrl } from "@/lib/server/video-storage";
export const runtime="nodejs";
export const maxDuration=30;
type Context={params:Promise<{id:string}>};
async function handle(request:Request,context:Context,cancel=false) {
  try {
    if(cancel && request.headers.get("origin")!==requestOrigin(request))
      return Response.json({error:"Invalid request origin."},{status:403});
    const {client,user}=await authenticatedClient(request);
    const id=z.uuid().parse((await context.params).id);
    let job=await ownedProcessing(id,user.id);
    if(!job) return Response.json({error:"Processing job not found."},{status:404});
    if(cancel) job=await cancelProcessing(job);
    const response:Record<string,unknown>={processing:{id:job.id,status:job.status},
      ...(["failed","stale","cancelled"].includes(job.status)?{error:job.error??(job.status==="stale"?"The video changed while processing. Reopen the editor.":"Processing was cancelled.")}:{})};
    if(job.status==="completed" && job.kind==="edit" && job.result) response.edit={
      revision:job.context.revision,sourcePath:job.context.source_path,storagePath:job.context.storage_path,
      originalDuration:job.result.original_duration,duration:job.result.duration,removed:job.result.removed,
      backgroundSounds:job.context.background_sounds,subtitles:job.context.subtitles,
      videoUrl:await publicVideoUrl(client,String(job.context.storage_path))};
    return Response.json(response,{headers:{"Cache-Control":"private, no-store"}});
  } catch(error) {
    const auth=error instanceof Error && error.message==="AUTH_REQUIRED";
    if(!auth) console.warn("Processing status unavailable");
    return Response.json({error:auth?"Sign in to view processing.":"Processing status is temporarily unavailable."},{status:auth?401:503});
  }
}
export async function GET(request:Request,context:Context){return handle(request,context);}
export async function DELETE(request:Request,context:Context){return handle(request,context,true);}
