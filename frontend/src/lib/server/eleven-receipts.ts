import "server-only";
import { createHash } from "node:crypto";
import { adminClient } from "./admin.ts";
import { elevenAssetId } from "./elevenlabs-id.ts";
import { downloadMediaBounded, uploadMedia } from "./video-storage.ts";

export type ReceiptInput = {
  ownerId: string; soundId?: string; projectId?: string; clipId?: string; jobId?: string;
  operation: "tts" | "dialogue" | "transcription" | "music" | "sfx";
  catalogue?: { kind: "music" | "sfx"; name: string; brief: string; originalPrompt?: string; duration: number; instrumental?: boolean; projectId?: string };
  idempotencyId: string; provider?: "elevenlabs" | "fal"; providerRequestId?: string; providerHistoryId?: string;
  modelId?: string; voiceId?: string; prompt?: string; r2Paths: string[]; characterCost?: number;
};
export type ReceiptJournal = { version: 1; id: string; ready: boolean; input: ReceiptInput;
  assets: Array<{ path: string; bytes: number; sha256: string }>; };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const receiptId = (owner: string, operation: string) => elevenAssetId(owner, ["eleven-receipt-v1", operation]);
export const receiptPath = (owner: string, id: string) => `r2:audio/eleven-receipts/${owner}/${id}.json`;
export function ownedAudioPath(owner: string, path: string) {
  return uuid.test(owner) && !path.includes("..") && (path.startsWith(`r2:audio/background-sounds/${owner}/`) || path.startsWith(`r2:motion-graphics/${owner}/`));
}
export function providerResponseMetadata(response: Response) {
  return {
    providerRequestId: response.headers.get("request-id") ?? response.headers.get("x-request-id") ?? undefined,
    providerHistoryId: response.headers.get("history-item-id") ?? response.headers.get("x-history-item-id") ?? undefined,
  };
}
function validate(input: ReceiptInput) {
  if (!uuid.test(input.ownerId) || !input.idempotencyId || !input.r2Paths.length || input.r2Paths.length > 12
      || !input.r2Paths.every(path => ownedAudioPath(input.ownerId, path))) throw new Error("Invalid audio receipt scope.");
}
export async function readReceipt(owner: string, id: string): Promise<ReceiptJournal | null> {
  if (!uuid.test(owner) || !uuid.test(id)) throw new Error("Invalid receipt identity.");
  try {
    const data = JSON.parse(Buffer.from(await downloadMediaBounded(receiptPath(owner, id), 64000)).toString()) as ReceiptJournal;
    if (data.version !== 1 || data.id !== id || data.input?.ownerId !== owner) throw new Error("Invalid audio receipt.");
    validate(data.input);
    return data;
  } catch (error) {
    // Missing receipts are expected for older audio. Other failures must not allow provider deletion.
    if (error && typeof error === "object" && ("name" in error && ["NoSuchKey", "NotFound"].includes(String(error.name))
        || "$metadata" in error && (error.$metadata as { httpStatusCode?: number })?.httpStatusCode === 404)) return null;
    throw error;
  }
}

/** Save provider identifiers before postprocessing; a pending receipt never authorizes deletion. */
export async function stageReceipt(input: ReceiptInput) {
  validate(input);
  const id = receiptId(input.ownerId, input.idempotencyId);
  const previous = await readReceipt(input.ownerId, id);
  if (previous?.ready) return;
  await uploadMedia(receiptPath(input.ownerId, id), Buffer.from(JSON.stringify({ version: 1, id, ready: false, input, assets: [] })), "application/json");
}

export async function syncReceipt(journal: ReceiptJournal) {
  const input = journal.input;
  validate(input);
  const db = adminClient();
  // Conflict on the primary key, not the old partial idempotency index (PostgreSQL 42P10).
  const existing = await db.from("comfyTR_eleven_receipts").select("id").eq("owner_id", input.ownerId)
    .eq("idempotency_id", input.idempotencyId).limit(1).maybeSingle();
  if (existing.error) throw existing.error;
  const row = { id: existing.data?.id ?? journal.id, owner_id: input.ownerId, sound_id: input.soundId ?? null,
    project_id: input.projectId ?? null, clip_id: input.clipId ?? null, job_id: input.jobId ?? null,
    operation: input.operation, idempotency_id: input.idempotencyId,
    provider: input.provider ?? "elevenlabs",
    provider_request_id: input.providerRequestId ?? null, provider_history_id: input.providerHistoryId ?? null,
    model_id: input.modelId ?? null, voice_id: input.voiceId ?? null, prompt: input.prompt ?? null,
    r2_paths: input.r2Paths, character_cost: input.characterCost != null && Number.isFinite(input.characterCost) && input.characterCost >= 0 ? Math.ceil(input.characterCost) : null };
  const { error } = await db.from("comfyTR_eleven_receipts").upsert(row, { onConflict: "id" });
  if (error) throw error;
  return row.id;
}

/** Verify durable output bytes, then journal the link before attempting database persistence. */
export async function insertReceipt(input: ReceiptInput) {
  validate(input);
  const id = receiptId(input.ownerId, input.idempotencyId);
  const previous = await readReceipt(input.ownerId, id);
  input = { ...previous?.input, ...input,
    providerRequestId: input.providerRequestId ?? previous?.input.providerRequestId,
    providerHistoryId: input.providerHistoryId ?? previous?.input.providerHistoryId };
  const assets = [];
  for (const path of input.r2Paths) {
    const bytes = await downloadMediaBounded(path, 25 * 1024 * 1024);
    if (!bytes.byteLength) throw new Error("Cannot archive an empty audio asset.");
    assets.push({ path, bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") });
  }
  const journal: ReceiptJournal = { version: 1, id, ready: true, input, assets };
  await uploadMedia(receiptPath(input.ownerId, id), Buffer.from(JSON.stringify(journal)), "application/json");
  return await syncReceipt(journal);
}
