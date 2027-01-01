import {
  isWeavemotionAdmin,
  privateAdminResponse,
} from "@/lib/server/admin-access";
import { adminClient } from "@/lib/server/admin";
import { adminAudience } from "@/lib/server/admin-audience";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!(await isWeavemotionAdmin(request)))
    return privateAdminResponse({ error: "Not found" }, 404);
  const { id } = await context.params;
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)
  )
    return privateAdminResponse({ error: "Not found" }, 404);
  try {
    const audience = await adminAudience(30);
    if (!audience.accounts.some((account) => account.id === id))
      return privateAdminResponse({ error: "Not found" }, 404);
    const { data, error } = await adminClient().auth.admin.getUserById(id);
    if (error || !data.user)
      return privateAdminResponse({ error: "Not found" }, 404);
    return privateAdminResponse({
      confirmed: Boolean(data.user.email_confirmed_at),
    });
  } catch {
    return privateAdminResponse(
      { error: "Account details are temporarily unavailable." },
      503,
    );
  }
}
