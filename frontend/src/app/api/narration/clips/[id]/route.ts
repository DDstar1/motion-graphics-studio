import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { clipNarrationForClient, updateClipNarration } from "@/lib/server/clip-narration";
import { elevenError } from "@/app/api/elevenlabs/shared";
export const runtime = "nodejs";
export const maxDuration = 300;
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  try {
    const { user } = await authenticatedClient(request), id = z.uuid().parse((await context.params).id);
    return Response.json(await clipNarrationForClient(user.id, id), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return elevenError(error); }
}
export async function POST(request: Request, context: Context) {
  try {
    const { user } = await authenticatedClient(request), id = z.uuid().parse((await context.params).id);
    return Response.json(await updateClipNarration(user.id, id), { headers: { "Cache-Control": "private, no-store" } });
  } catch(error) { return elevenError(error); }
}
