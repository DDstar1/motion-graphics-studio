import { isPlatformAdmin } from "@/lib/server/billing-access";
import { environmentControl } from "@/lib/server/environment-control";
import { authenticatedClient } from "@/lib/server/render-auth";
import { requestOrigin } from "@/lib/request-origin";

export const runtime = "nodejs";

const response = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      Vary: "Authorization, Origin",
      "X-Robots-Tag": "noindex",
    },
  });

async function owner(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    return isPlatformAdmin(user) ? user : null;
  } catch {
    return undefined;
  }
}

export async function GET(request: Request) {
  const user = await owner(request);
  if (user === undefined) return response({ error: "Authentication required." }, 401);
  if (!user) return response({ error: "Forbidden." }, 403);
  try {
    const result = await environmentControl("GET");
    return response(result.data, result.status);
  } catch {
    // Never return controller paths, values, or exception messages.
    return response({ error: "Environment settings are temporarily unavailable." }, 503);
  }
}

export async function PATCH(request: Request) {
  const user = await owner(request);
  if (user === undefined) return response({ error: "Authentication required." }, 401);
  if (!user) return response({ error: "Forbidden." }, 403);
  try {
    if (request.headers.get("origin") !== requestOrigin(request))
      return response({ error: "Invalid request origin." }, 403);
    if (!request.headers.get("content-type")?.startsWith("application/json"))
      return response({ error: "Expected JSON." }, 415);
    const reader = request.body?.getReader();
    if (!reader) return response({ error: "Request body is required." }, 400);
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 128 * 1024) {
        await reader.cancel();
        return response({ error: "Request is too large." }, 413);
      }
      chunks.push(part.value);
    }
    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return response({ error: "Invalid JSON." }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body))
      return response({ error: "Invalid changes." }, 400);
    const input = body as Record<string, unknown>;
    if (typeof input.version !== "string" || input.version.length > 128 ||
        !input.changes || typeof input.changes !== "object" || Array.isArray(input.changes))
      return response({ error: "Invalid changes." }, 400);
    const result = await environmentControl("POST", {
      version: input.version,
      changes: input.changes,
    });
    return response(result.data, result.status);
  } catch {
    return response({ error: "Environment changes could not be queued." }, 503);
  }
}
