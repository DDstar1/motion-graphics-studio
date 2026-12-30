import "server-only";
import {createHash} from "node:crypto";
import {z} from "zod";
import {falQueueSubmit,falQueuePoll,falDownloadAudio,FalAudioError} from "./fal-audio.ts";
import {readMediaJsonVersion,writeMediaJsonVersion} from "./video-storage.ts";
import {elevenAssetId} from "./elevenlabs-id.ts";
import {recordUsage} from "./generation-usage.ts";

export const MOTION_PLAN_MODEL="anthropic/claude-haiku-5.5";
export const MOTION_SOURCE_MODEL="anthropic/claude-sonnet-5.6";
export const MOTION_IMAGE_MODEL="fal-ai/flux-2/klein/4b";
export const MOTION_ROUTER="openrouter/router/vision";
export const MOTION_IMAGE_SIZE={width:720,height:1280} as const;
export class FalMotionError extends Error {
  readonly status:number;
  constructor(message:string,status=503){super(message);this.status=status;this.name="FalMotionError";}
}
type Operation={ownerId:string;projectId:string;action:string;identity?:unknown;estimatedUsd?:number};
type Job=Awaited<ReturnType<typeof falQueueSubmit>>;
type Saved={version:1;endpoint:string;state:"submitting"|"queued"|"completed"|"rejected";startedAt:string;job?:Job;result?:unknown};
type Usage={prompt_tokens?:number;completion_tokens?:number;cost?:number;prompt_tokens_details?:{cached_tokens?:number}};
type RouterResult={output?:string;usage?:Usage;error?:unknown;partial?:boolean};
export type MotionContent={type:"input_text";text:string}|{type:"input_image";image_url:string;media_key?:string};
export type MotionMessage={role:"user"|"assistant";content:string|MotionContent[]};
function errorForClient(error:unknown):Error {
  return error instanceof FalAudioError?new FalMotionError(error.message.replace(/audio/gi,"generation"),error.status):error instanceof Error?error:new FalMotionError("Generation could not finish. Retry to resume the saved request.");
}
function publicResult(endpoint:string,result:unknown):unknown {
  if(endpoint!==MOTION_ROUTER)return result;
  const r=result as RouterResult;
  return {output:r.output,usage:r.usage,error:r.error,partial:r.partial};
}
/** Persist accepted jobs privately before waiting. An ambiguous purchase is never repeated. */
export async function falMotionJob<T>(endpoint:string,input:Record<string,unknown>,timeout:number,operation:Operation):Promise<T>{
  if(!process.env.FAL_API_KEY?.trim())throw new FalMotionError("Motion generation is temporarily unavailable. Configure the server fal service.");
  if(![MOTION_ROUTER,MOTION_IMAGE_MODEL].includes(endpoint)||!/^[a-f0-9-]{36}$/i.test(operation.ownerId)||!operation.projectId)
    throw new FalMotionError("Invalid motion generation operation.",400);
  const hash=createHash("sha256").update(JSON.stringify([endpoint,operation.projectId,operation.action,operation.identity??input])).digest("hex");
  const path=`r2:motion-graphics/fal-jobs/${operation.ownerId}/${hash}.json`;
  let saved=await readMediaJsonVersion<Saved>(path);
  try {
    if(!saved||saved.value.state==="rejected"){
      const claim:Saved={version:1,endpoint,state:"submitting",startedAt:new Date().toISOString()};
      if(!await writeMediaJsonVersion(path,claim,saved?.etag??null))throw new FalMotionError("This generation request is already being prepared. Retry to resume it.",409);
      saved=await readMediaJsonVersion<Saved>(path);if(!saved)throw new FalMotionError("The generation claim could not be read.");
      let job:Job;
      try{job=await falQueueSubmit(endpoint,input);}catch(error){
        if(error instanceof FalAudioError&&error.confirmedRejection)await writeMediaJsonVersion(path,{...claim,state:"rejected"},saved.etag);
        throw error;
      }
      if(!await writeMediaJsonVersion(path,{...claim,state:"queued",job},saved.etag))throw new FalMotionError("The accepted generation request needs recovery. It will not be purchased again automatically.",409);
      saved=await readMediaJsonVersion<Saved>(path);
    }
    if(!saved||saved.value.version!==1||saved.value.endpoint!==endpoint)throw new FalMotionError("The saved generation request is invalid.");
    let result=saved.value.result;
    if(saved.value.state!=="completed"){
      if(!saved.value.job)throw new FalMotionError("The generation submission is unconfirmed. It will not be purchased again automatically.",409);
      result=publicResult(endpoint,await falQueuePoll(saved.value.job,timeout,1000000));
      if(!await writeMediaJsonVersion(path,{...saved.value,state:"completed",result},saved.etag)){
        const latest=await readMediaJsonVersion<Saved>(path);
        if(latest?.value.state!=="completed")throw new FalMotionError("The generation result needs recovery.",409);
        result=latest.value.result;
      }
    }
    const usage=(result as RouterResult)?.usage;
    const usd=typeof usage?.cost==="number"&&Number.isFinite(usage.cost)&&usage.cost>=0?usage.cost:operation.estimatedUsd;
    // The private R2 result is authoritative even if the optional analytics migration is pending.
    await recordUsage({id:elevenAssetId(operation.ownerId,["fal-motion-usage",hash]),owner_id:operation.ownerId,project_id:operation.projectId,
      provider:"fal",external_id:saved.value.job?.requestId??hash,model:typeof input.model==="string"?input.model:endpoint,action:operation.action,status:(result as RouterResult)?.error||(result as RouterResult)?.partial?"failed":"completed",
      input_tokens:usage?.prompt_tokens??null,output_tokens:usage?.completion_tokens??null,cached_tokens:usage?.prompt_tokens_details?.cached_tokens??null,
      estimated_cost_cents:usd===undefined?null:usd*100,rate_snapshot:{reported_cost_usd:usage?.cost??null,estimated_usd:operation.estimatedUsd??null},
      created_at:saved.value.startedAt,completed_at:new Date().toISOString()});
    return result as T;
  }catch(error){throw errorForClient(error);}
}

function textOf(message:MotionMessage){return typeof message.content==="string"?message.content:message.content.filter((c):c is Extract<MotionContent,{type:"input_text"}>=>c.type==="input_text").map(c=>c.text).join("\n");}
/** The router accepts one prompt; preserve every correction turn and stable media identity. */
export async function falStructured<T>(args:{model:typeof MOTION_PLAN_MODEL|typeof MOTION_SOURCE_MODEL;instructions:string;messages:MotionMessage[];schema:z.ZodType<T>;maxTokens:number;timeout:number;operation:Operation}){
  const messages=[...args.messages];
  for(let attempt=0;attempt<2;attempt++){
    const images=messages.flatMap(m=>typeof m.content==="string"?[]:m.content.filter((c):c is Extract<MotionContent,{type:"input_image"}>=>c.type==="input_image"));
    const turns=messages.map(m=>({role:m.role,text:textOf(m)}));
    const request={model:args.model,system_prompt:args.instructions+"\nReturn only strict JSON matching this schema: "+JSON.stringify(z.toJSONSchema(args.schema)),
      prompt:JSON.stringify(turns),image_urls:images.map(c=>c.image_url),max_tokens:args.maxTokens,reasoning:args.model===MOTION_SOURCE_MODEL,enable_web_search:false};
    const identity={...request,image_urls:images.map(c=>c.media_key??c.image_url)};
    const result=await falMotionJob<RouterResult>(MOTION_ROUTER,request,args.timeout,{...args.operation,identity});
    if(result.error||result.partial||typeof result.output!=="string"||!result.output.trim())throw new FalMotionError("The director returned incomplete output. Retry to resume or update your brief.");
    let text=result.output.trim();const fence=/^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(text);if(fence)text=fence[1];
    let parsed:ReturnType<typeof args.schema.safeParse>|undefined;
    try{parsed=args.schema.safeParse(JSON.parse(text));}catch{}
    if(parsed?.success)return{output_parsed:parsed.data,output_text:text};
    if(attempt===1)throw new FalMotionError("The director returned invalid structured output. Your saved plan and narration are unchanged.");
    messages.push({role:"assistant",content:result.output},{role:"user",content:"The previous response did not match the required JSON schema. Return a complete valid JSON object, with all required fields and no markdown. Preserve the original brief and exact narration."});
  }
  throw new FalMotionError("The director could not finish.");
}
export async function downloadMotionImage(url:string){try{return await falDownloadAudio(url,20*1024*1024);}catch(error){throw errorForClient(error);}}
