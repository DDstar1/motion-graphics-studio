import "server-only";
import { adminClient } from "./admin.ts";

export type ReceiptInput = {
  ownerId: string;
  soundId?: string;
  projectId?: string;
  clipId?: string;
  jobId?: string;
  operation: "tts" | "dialogue" | "transcription" | "music" | "sfx";
  idempotencyId: string;
  providerRequestId?: string;
  providerHistoryId?: string;
  modelId?: string;
  voiceId?: string;
  prompt?: string;
  r2Paths: string[];
  characterCost?: number;
};

export async function insertReceipt(input: ReceiptInput) {
  const { error } = await adminClient().from("comfyTR_eleven_receipts").upsert({
    owner_id: input.ownerId,
    sound_id: input.soundId ?? null,
    project_id: input.projectId ?? null,
    clip_id: input.clipId ?? null,
    job_id: input.jobId ?? null,
    operation: input.operation,
    idempotency_id: input.idempotencyId,
    provider_request_id: input.providerRequestId ?? null,
    provider_history_id: input.providerHistoryId ?? null,
    model_id: input.modelId ?? null,
    voice_id: input.voiceId ?? null,
    prompt: input.prompt ?? null,
    r2_paths: input.r2Paths,
    character_cost: input.characterCost ?? null,
  }, { onConflict: "idempotency_id", ignoreDuplicates: true });
  if (error) console.error("Receipt insert failed", { idempotencyId: input.idempotencyId, message: error.message });
}
