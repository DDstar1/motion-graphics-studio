import { isWeavemotionAdmin } from "@/lib/server/admin-access";
export const runtime = "nodejs";
export async function GET(request: Request) {
  return new Response(null, {
    status: (await isWeavemotionAdmin(request)) ? 204 : 404,
    headers: { "Cache-Control": "private, no-store", Vary: "Authorization" },
  });
}
