import "server-only";

import {
  createClient,
  type SupabaseClient,
} from "@supabase/supabase-js";

/**
 * The small, verified subset of the access-token claims that API routes use.
 * Supabase does not include the complete Auth user record in a JWT.
 */
export type AuthenticatedUser = {
  id: string;
  email?: string;
  user_metadata: { full_name?: string };
};

export async function authenticatedClient(request: Request): Promise<{
  client: SupabaseClient;
  user: AuthenticatedUser;
}> {
  const token = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!token || !url || !key) throw new Error("AUTH_REQUIRED");
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  // getUser() always calls /auth/v1/user. getClaims() verifies the signed
  // access token against the cached JWKS when asymmetric signing is enabled,
  // which avoids an Auth API call for every authenticated application route.
  const { data, error } = await client.auth.getClaims(token);
  const claims = data?.claims;
  if (error || !claims?.sub) {
    console.warn("Render authentication failed", JSON.stringify({
      name: error?.name,
      code: error?.code,
      status: error?.status,
    }));
    if (error?.name === "AuthRetryableFetchError")
      throw new Error("Account verification is temporarily unavailable. Please try again.");
    throw new Error("AUTH_REQUIRED");
  }
  return {
    client,
    user: {
      id: claims.sub,
      ...(typeof claims.email === "string" ? { email: claims.email } : {}),
      user_metadata: typeof claims.user_metadata?.full_name === "string"
        ? { full_name: claims.user_metadata.full_name }
        : {},
    },
  };
}

/** Verify a bearer token for routes that need an owner ID but no database client. */
export async function authenticatedUser(request: Request) {
  return (await authenticatedClient(request)).user;
}
