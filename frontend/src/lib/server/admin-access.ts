import "server-only";
import { adminClient } from "./admin.ts";

/** Same verified owner policy as comfyTR_admin_records. Never use browser metadata. */
export async function isWeavemotionAdmin(request: Request) {
  const match = /^Bearer ([^\s]+)$/i.exec(
    request.headers.get("authorization") ?? "",
  );
  if (!match || match[1].length > 8192) return false;
  try {
    const { data, error } = await adminClient().auth.getUser(match[1]);
    return (
      !error &&
      Boolean(data.user?.email_confirmed_at) &&
      data.user?.email?.toLowerCase() === "abhuluimendestiny@gmail.com"
    );
  } catch {
    return false;
  }
}
export function privateAdminResponse(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      Vary: "Authorization",
      "X-Robots-Tag": "noindex",
    },
  });
}
