// Run once using server-side environment variables. Never use a browser key.
import { createClient } from "@supabase/supabase-js";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
  key =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
if (!url || !key)
  throw new Error("Set the Supabase URL and service key in the environment.");
const db = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const name = "weavemotion-site-activity";
const existing = await db.storage.getBucket(name);
if (existing.data?.public)
  throw new Error(
    "Visitor storage must be private. Review the bucket before proceeding.",
  );
if (!existing.data) {
  const { error } = await db.storage.createBucket(name, {
    public: false,
    fileSizeLimit: 8192,
    allowedMimeTypes: ["application/json"],
  });
  if (error) throw new Error("Could not provision private visitor storage.");
}
console.log(
  "Private Weavemotion visitor storage is ready. No public bucket policies are required.",
);
