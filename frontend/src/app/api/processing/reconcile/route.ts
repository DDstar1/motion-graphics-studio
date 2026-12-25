import { verifyProcessingCallback, reconcileProcessing } from "@/lib/server/video-processor";
export const runtime="nodejs";
export const maxDuration=30;
export async function POST(request:Request) {
  const raw=await request.text();
  if(raw.length>4096 || !verifyProcessingCallback(raw,request.headers.get("x-processor-timestamp"),request.headers.get("x-processor-signature")))
    return Response.json({error:"Unauthorized"},{status:401});
  try {return Response.json({checked:await reconcileProcessing()});}
  catch {return Response.json({error:"Retry reconciliation"},{status:503});}
}
