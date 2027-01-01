import {
  isWeavemotionAdmin,
  privateAdminResponse,
} from "@/lib/server/admin-access";
import { adminAudience } from "@/lib/server/admin-audience";
export const runtime = "nodejs";
export async function GET(request: Request) {
  if (!(await isWeavemotionAdmin(request)))
    return privateAdminResponse({ error: "Not found" }, 404);
  const days = Number(new URL(request.url).searchParams.get("days") ?? 30);
  if (![7, 30, 90].includes(days))
    return privateAdminResponse({ error: "Choose 7, 30 or 90 days." }, 400);
  try {
    return privateAdminResponse(await adminAudience(days));
  } catch {
    return privateAdminResponse(
      { error: "Could not load accounts and activity. Please retry." },
      503,
    );
  }
}
