import { authenticatedClient } from "@/lib/server/render-auth";
import { isPlatformAdmin } from "@/lib/server/billing-access";
import { isRenderProfileConfigured } from "@/lib/server/vast-render";

export const runtime = "nodejs";

export async function GET(request: Request) {
  let admin = false;
  if (request.headers.has("authorization")) {
    try { admin = isPlatformAdmin((await authenticatedClient(request)).user); }
    catch { /* Public capability lookup never grants access on failed authentication. */ }
  }
  return Response.json({
    standard: isRenderProfileConfigured("standard"),
    enhanced: admin && isRenderProfileConfigured("enhanced"),
    high_quality: admin,
    fast_generation: admin,
    adapters: { realism_people: true, motion_repair: true, motion_repair_strength: 0.5 },
    standard_worker_limit: isRenderProfileConfigured("standard") ? 1 : 0,
    sampling: {
      default: "ref2va-16step",
      available: ["ref2va-16step", "baseline", "ref2va-turbo-8step"],
      scope: "owned-project",
    },
  }, { headers: { "Cache-Control": "private, no-store", "Vary": "Authorization" } });
}
