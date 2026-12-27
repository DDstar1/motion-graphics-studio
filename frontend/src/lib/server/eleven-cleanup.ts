import "server-only";
import { adminClient } from "./admin.ts";
import { elevenRequest } from "./elevenlabs.ts";

const BATCH_SIZE = 10;
const MAX_ATTEMPTS = 5;

async function r2PathExists(path: string): Promise<boolean> {
  try {
    const { videoSize } = await import("./video-storage.ts");
    const size = await videoSize(path);
    return size > 0;
  } catch { return false; }
}

async function deleteHistoryItem(historyId: string): Promise<boolean> {
  try {
    await elevenRequest(`/v1/history/${encodeURIComponent(historyId)}`, undefined, 10000);
    return false;
  } catch {
    try {
      const key = process.env.ELEVENLABS_API_KEY?.trim();
      if (!key) return false;
      const response = await fetch(`https://api.elevenlabs.io/v1/history/${encodeURIComponent(historyId)}`, {
        method: "DELETE", headers: { "xi-api-key": key }, signal: AbortSignal.timeout(10000),
      });
      return response.ok || response.status === 404;
    } catch { return false; }
  }
}

export async function processProviderCleanup() {
  const db = adminClient();
  const { data: receipts, error } = await db.from("comfyTR_eleven_receipts")
    .select("id,provider_history_id,r2_paths,provider_delete_attempts,operation")
    .eq("provider_deleted", false)
    .not("provider_history_id", "is", null)
    .in("operation", ["tts", "dialogue"])
    .lt("provider_delete_attempts", MAX_ATTEMPTS)
    .lt("created_at", new Date(Date.now() - 60_000).toISOString())
    .order("created_at", { ascending: true })
    .limit(BATCH_SIZE);
  if (error || !receipts?.length) return 0;

  let cleaned = 0;
  for (const receipt of receipts) {
    const r2Paths = (receipt.r2_paths as string[]) ?? [];
    const allVerified = r2Paths.length === 0 || (await Promise.all(r2Paths.map(r2PathExists))).every(Boolean);
    if (!allVerified) {
      await db.from("comfyTR_eleven_receipts").update({
        provider_delete_attempts: (receipt.provider_delete_attempts as number) + 1,
        provider_delete_error: "R2 verification failed — some paths missing",
      }).eq("id", receipt.id);
      continue;
    }
    const deleted = await deleteHistoryItem(receipt.provider_history_id as string);
    if (deleted) {
      await db.from("comfyTR_eleven_receipts").update({ provider_deleted: true, provider_delete_error: null }).eq("id", receipt.id);
      cleaned++;
    } else {
      await db.from("comfyTR_eleven_receipts").update({
        provider_delete_attempts: (receipt.provider_delete_attempts as number) + 1,
        provider_delete_error: "Provider deletion request failed",
      }).eq("id", receipt.id);
    }
  }
  return cleaned;
}
