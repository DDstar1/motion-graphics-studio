import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { adminClient } from "@/lib/server/admin";
import { authenticatedClient, type AuthenticatedUser } from "@/lib/server/render-auth";

// The server submits full-story clips on the owner's behalf after the page is
// closed. It signs those calls with a short-lived HMAC of the service key;
// browsers cannot produce one.
const HEADER = "x-clipweave-internal-render";
const TTL_MS = 5 * 60 * 1000;

function sign(ownerId: string, expiresAt: number) {
  const secret = process.env.SUPABASE_SERVICE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("SUPABASE_SERVICE_KEY is not configured.");
  return createHmac("sha256", secret).update(`internal-render.${ownerId}.${expiresAt}`).digest("hex");
}

export function internalRenderHeaders(ownerId: string): Record<string, string> {
  const expiresAt = Date.now() + TTL_MS;
  return { [HEADER]: `${ownerId}.${expiresAt}.${sign(ownerId, expiresAt)}` };
}

function internalOwner(request: Request) {
  const value = request.headers.get(HEADER);
  const match = value && /^([0-9a-f-]{36})\.(\d+)\.([a-f0-9]{64})$/.exec(value);
  if (!match) return null;
  const [, ownerId, expires, signature] = match;
  if (Number(expires) < Date.now()) return null;
  const expected = Buffer.from(sign(ownerId, Number(expires)), "hex");
  const given = Buffer.from(signature, "hex");
  return expected.length === given.length && timingSafeEqual(expected, given) ? ownerId : null;
}

// Who a render request acts for: a signed server call acts for its owner with
// the service client; anything else must carry the user's own session.
export async function renderActor(request: Request): Promise<{ client: SupabaseClient; user: User | AuthenticatedUser; internal: boolean }> {
  const ownerId = internalOwner(request);
  if (!ownerId) return { ...(await authenticatedClient(request)), internal: false };
  const client = adminClient();
  const { data, error } = await client.auth.admin.getUserById(ownerId);
  if (error || !data.user) throw new Error("AUTH_REQUIRED");
  return { client, user: data.user, internal: true };
}
