import { createClient } from "@supabase/supabase-js";
import { Agent } from "node:https";
import { S3Client, HeadBucketCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";

const apply = process.argv.includes("--apply");
const privateIds = new Set(process.argv.filter(arg => arg.startsWith("--private=")).map(arg => arg.slice(10)));
const max = Number(process.argv.find(arg => arg.startsWith("--limit="))?.slice(8) ?? Infinity);
if (!(max > 0)) throw new Error("Use a positive migration limit.");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, { auth: { persistSession: false } });
const bucket = process.env.CLOUDFLARE_R2_BUCKET;
const storage = new S3Client({ region: "auto", forcePathStyle: true, endpoint: process.env.CLOUDFLARE_S3_API_ENDPOINT,
  requestHandler: { httpsAgent: new Agent({ proxyEnv: process.env }) },
  credentials: { accessKeyId: process.env.CLOUDFLARE_ACCESS_KEY_ID, secretAccessKey: process.env.CLOUDFLARE_SECRET_ACCESS_KEY } });

async function provider(path, body) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch("https://api.elevenlabs.io" + path, {
      method: body ? "POST" : "GET",
      headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(90000),
    });
    if (response.status === 429 && attempt < 3) {
      await new Promise(resolve => setTimeout(resolve, Math.min(30000, Math.max(1000 * 2 ** attempt, Number(response.headers.get("retry-after") || 0) * 1000))));
      continue;
    }
    if (!response.ok) throw Object.assign(new Error(`ElevenLabs HTTP ${response.status}`), { status: response.status });
    return response.json();
  }
}

async function personalVoices() {
  const voices = [];
  let token;
  do {
    const page = await provider("/v2/voices?voice_type=personal&page_size=100" + (token ? "&next_page_token=" + encodeURIComponent(token) : ""));
    voices.push(...page.voices);
    token = page.has_more ? page.next_page_token : null;
    if (page.has_more && !token) throw new Error("Incomplete provider catalogue.");
  } while (token);
  return voices;
}

async function update(table, id, values) {
  const { error } = await db.from(table).update(values).eq("id", id).select("id").single();
  if (error) throw error;
}

const subscription = await provider("/v1/user/subscription");
const initial = await personalVoices();
let slots = Math.max(0, subscription.voice_limit - initial.length);
console.log({ mode: apply ? "apply" : "dry-run", tier: subscription.tier, slots });
let migrated = 0;
let purchases = 0;
const storageAvailable = !apply || await storage.send(new HeadBucketCommand({ Bucket: bucket })).then(() => true, () => false);
if (!storageAvailable) console.log("R2 preflight failed; only existing provider bindings will be verified.");
for (const scope of ["platform", "user"]) {
  const table = `comfyTR_${scope}_voices`;
  const { data: rows, error } = await db.from(table).select("*").eq("status", "ready").order("created_at").order("id");
  if (error) throw error;
  for (const row of rows) {
    const report = status => console.log({ scope, id: row.id, status });
    const oldProviderId = row.runpod_job_id?.startsWith("elevenlabs:") ? JSON.parse(row.runpod_job_id.slice(11)).voiceId : null;
    if (oldProviderId && scope === "user") {
      try {
        await provider("/v1/voices/" + encodeURIComponent(oldProviderId));
        if (apply && !row.elevenlabs_voice_id) await update(table, row.id, {
          elevenlabs_voice_id: oldProviderId, elevenlabs_sync_status: "ready",
          elevenlabs_preview_storage_path: row.storage_path, elevenlabs_synced_at: new Date().toISOString(),
        });
        report("existing provider voice verified");
      } catch { report("existing provider voice could not be verified"); }
      continue;
    }
    if (scope === "user" && !privateIds.has(row.id)) { report("private design requires per-voice authorization"); continue; }
    const marker = `[clipweave:${scope}:${row.id}]`;
    const existing = initial.find(voice => voice.description?.endsWith(marker));
    const boundId = row.elevenlabs_voice_id || existing?.voice_id;
    if (boundId) {
      try { await provider("/v1/voices/" + encodeURIComponent(boundId)); }
      catch { report("existing mapping could not be verified"); continue; }
      if (row.elevenlabs_sync_status === "ready") { report("already ready"); continue; }
    }
    if (!apply) { report(boundId ? "reconcile saved voice" : "eligible for design"); continue; }
    if (!boundId && (purchases >= max || slots < 1)) { report("capacity or run limit reached"); continue; }
    if (!storageAvailable) { report("R2 unavailable"); continue; }
    let state = row.elevenlabs_migration_state;
    const path = `r2:audio/${scope}/${row.id}/elevenlabs-legacy-preview.mp3`;
    try {
      let id = boundId;
      if (!id && state?.stage === "saving") { report("provider save unconfirmed; check catalogue before retry"); continue; }
      if (!id && state?.stage === "designing") { report("provider design unconfirmed; inspect before retry"); continue; }
      if (!id && !state?.candidate) {
        const description = [row.voice_description, `Language: ${row.language}.`, ...(row.tags ?? [])].filter(Boolean).join(" ").slice(0, 1000);
        const sample = (row.sample_text ?? "").trim();
        const preview = (sample.length >= 100 ? sample : `${sample} Take a moment to breathe. Every story begins with a choice, and this is where our next chapter starts.`).slice(0, 1000);
        const account = await provider("/v1/user/subscription");
        if (account.status !== "active" || account.character_limit - account.character_count < 1000 + preview.length * 6) {
          report("insufficient credit headroom"); continue;
        }
        const { data: claim, error: claimError } = await db.from(table).update({
          elevenlabs_sync_status: "processing", elevenlabs_migration_state: { stage: "designing" },
        }).eq("id", row.id).in("elevenlabs_sync_status", ["pending","failed"]).is("elevenlabs_voice_id", null).select("id").maybeSingle();
        if (claimError) throw claimError;
        if (!claim) { report("already claimed"); continue; }
        state = { stage: "designing" };
        purchases++;
        const result = await provider("/v1/text-to-voice/design?output_format=mp3_44100_128",
          { voice_description: description, text: preview, model_id: "eleven_ttv_v3" });
        const candidate = result.previews?.find(item => typeof item.generated_voice_id === "string" &&
          typeof item.audio_base_64 === "string" && item.audio_base_64.length > 1000 && item.audio_base_64.length < 6000000);
        if (!candidate) throw new Error("No valid provider preview.");
        await storage.send(new PutObjectCommand({ Bucket: bucket, Key: path.slice(3), Body: Buffer.from(candidate.audio_base_64, "base64"), ContentType: "audio/mpeg" }));
        state = { stage: "preview", candidate: candidate.generated_voice_id };
        await update(table, row.id, { elevenlabs_migration_state: state });
      }
      if (!id) {
        const current = await personalVoices();
        const matched = current.find(voice => voice.description?.endsWith(marker));
        if (matched) id = matched.voice_id;
        else {
          if (current.length >= subscription.voice_limit) { report("no voice slots remain"); continue; }
          const { data: claim, error: claimError } = await db.from(table).update({ elevenlabs_migration_state: { ...state, stage: "saving" } })
            .eq("id", row.id).eq("elevenlabs_migration_state->>stage", "preview").select("id").maybeSingle();
          if (claimError) throw claimError;
          if (!claim) { report("save already claimed"); continue; }
          state = { ...state, stage: "saving" };
          const voice = await provider("/v1/text-to-voice", { voice_name: row.name.slice(0, 80),
            voice_description: `${row.voice_description.slice(0, 900)} ${marker}`, generated_voice_id: state.candidate });
          if (typeof voice.voice_id !== "string") throw new Error("Provider save unconfirmed.");
          id = voice.voice_id;
          slots--;
        }
        await update(table, row.id, { elevenlabs_voice_id: id });
      }
      await provider("/v1/voices/" + encodeURIComponent(id));
      await storage.send(new HeadObjectCommand({ Bucket: bucket, Key: path.slice(3) }));
      await update(table, row.id, { elevenlabs_voice_id: id, elevenlabs_preview_storage_path: path,
        elevenlabs_sync_status: "ready", elevenlabs_synced_at: new Date().toISOString(), elevenlabs_error_message: null, elevenlabs_migration_state: null });
      migrated++;
      report("migrated");
    } catch (error) {
      const confirmedRejection = error.status >= 400 && error.status < 500;
      if (confirmedRejection && state?.stage === "designing") state = null;
      else if (confirmedRejection && state?.stage === "saving") state = { ...state, stage: "preview" };
      const message = confirmedRejection ? `Provider rejected the operation (HTTP ${error.status}).` : "Migration incomplete; reconcile provider and stored preview before retry.";
      await update(table, row.id, { elevenlabs_sync_status: "failed", elevenlabs_error_message: message, elevenlabs_migration_state: state });
      report(message);
      if (!confirmedRejection) purchases = max;
    }
  }
}
console.log({ migrated });
