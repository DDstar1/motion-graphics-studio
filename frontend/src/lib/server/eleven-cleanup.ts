import "server-only";
import { createHash } from "node:crypto";
import { catalogueAudio } from "./audio-catalogue.ts";
import { adminClient } from "./admin.ts";
import { downloadMediaBounded, listElevenReceiptPaths, readMediaJsonVersion, writeMediaJsonVersion } from "./video-storage.ts";
import { ownedAudioPath, readReceipt, receiptId, syncReceipt } from "./eleven-receipts.ts";

const MAX_ATTEMPTS = 5;
const cursorPath = "r2:audio/eleven-receipt-recovery-cursor.json";
/** R2 is the durable outbox if the database write failed after a paid operation. */
export async function recoverReceiptOutbox() {
  const state = await readMediaJsonVersion<{ cursor?: string }>(cursorPath);
  const page = await listElevenReceiptPaths(state?.value.cursor);
  let recovered = 0;
  for (const path of page.paths) {
    const [, owner, id] = path.match(/\/([a-f0-9-]{36})\/([a-f0-9-]{36})\.json$/i) ?? [];
    if (!owner || !id) continue;
    try {
      const journal = await readReceipt(owner, id);
      if (journal?.ready && receiptId(owner, journal.input.idempotencyId) === id) {
        const savedReceiptId = await syncReceipt(journal);
        if (journal.input.catalogue && journal.input.r2Paths.length === 1) await catalogueAudio({ ...journal.input.catalogue,
          ownerId: owner, receiptId: savedReceiptId, r2Path: journal.input.r2Paths[0] });
        recovered++;
      }
    } catch { console.error("Audio receipt recovery deferred", { id }); }
  }
  await writeMediaJsonVersion(cursorPath, { cursor: page.cursor }, state?.etag ?? null);
  return recovered;
}

export async function processProviderCleanup() {
  await recoverReceiptOutbox();
  const db = adminClient();
  const { data: receipts, error } = await db.from("comfyTR_eleven_receipts")
    .select("id,owner_id,sound_id,idempotency_id,provider_history_id,r2_paths,provider_delete_attempts,operation")
    .eq("provider_deleted", false).not("provider_history_id", "is", null)
    .in("operation", ["tts", "dialogue"]).lt("provider_delete_attempts", MAX_ATTEMPTS)
    .lt("created_at", new Date(Date.now() - 60_000).toISOString()).order("created_at", { ascending: true }).limit(5);
  if (error) throw error;
  let cleaned = 0;
  for (const receipt of receipts ?? []) {
    try {
      const journal = await readReceipt(receipt.owner_id, receiptId(receipt.owner_id, receipt.idempotency_id));
      const paths: string[] = receipt.r2_paths ?? [];
      if (journal?.input.provider === "fal") continue;
      if (!journal?.ready || journal.input.providerHistoryId !== receipt.provider_history_id || !paths.length
          || !journal.assets.length || paths.length !== journal.assets.length
          || new Set(paths).size !== paths.length || !paths.every(path => ownedAudioPath(receipt.owner_id, path)))
        throw new Error("A complete verified R2 receipt is required before source deletion.");
      if (receipt.sound_id) {
        const sound = await db.from("comfyTR_background_sounds").select("storage_path,status").eq("id", receipt.sound_id).eq("owner_id", receipt.owner_id).maybeSingle();
        if (sound.error) throw sound.error;
        if (sound.data?.status !== "ready" || !paths.includes(sound.data.storage_path)) throw new Error("Audio is not yet linked to a ready sound record.");
      }
      for (const asset of journal.assets) {
        if (!paths.includes(asset.path) || !Number.isSafeInteger(asset.bytes) || asset.bytes < 1 || asset.bytes > 25 * 1024 * 1024)
          throw new Error("Invalid R2 asset verification data.");
        const bytes = await downloadMediaBounded(asset.path, asset.bytes);
        if (bytes.byteLength !== asset.bytes || createHash("sha256").update(bytes).digest("hex") !== asset.sha256)
          throw new Error("R2 copy verification failed; provider source was retained.");
      }
      const key = process.env.ELEVENLABS_API_KEY?.trim();
      if (!key) throw new Error("Provider cleanup key is not configured.");
      // Delete directly: a successful GET must never suppress the DELETE request.
      const response = await fetch(`https://api.elevenlabs.io/v1/history/${encodeURIComponent(receipt.provider_history_id)}`, {
        method: "DELETE", headers: { "xi-api-key": key }, signal: AbortSignal.timeout(10000),
      });
      if (!response.ok && response.status !== 404) throw new Error(`Provider cleanup returned HTTP ${response.status}.`);
      const updated = await db.from("comfyTR_eleven_receipts").update({ provider_deleted: true, provider_delete_error: null })
        .eq("id", receipt.id).eq("owner_id", receipt.owner_id);
      if (updated.error) throw updated.error;
      cleaned++;
    } catch (failure) {
      const updated = await db.from("comfyTR_eleven_receipts").update({ provider_delete_attempts: receipt.provider_delete_attempts + 1,
        provider_delete_error: failure instanceof Error ? failure.message : "Audio cleanup deferred." }).eq("id", receipt.id).eq("owner_id", receipt.owner_id);
      if (updated.error) throw updated.error;
    }
  }
  return cleaned;
}
