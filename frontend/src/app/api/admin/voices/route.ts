import { requestOrigin } from "@/lib/request-origin";
import { z } from 'zod';
import { authenticatedClient } from '@/lib/server/render-auth';
import { isPlatformAdmin } from '@/lib/server/billing-access';
import { adminClient } from '@/lib/server/admin';
import { generateVoiceTags } from '@/lib/server/voice-tags';
import { initialVastVoiceState } from '@/lib/server/vast-voice';

export const runtime = 'nodejs';
const voices = 'comfyTR_platform_voices';
const schema = z.object({ name: z.string().trim().min(1).max(80), voiceDescription: z.string().trim().min(1).max(1000), sampleText: z.string().trim().min(1).max(2000), language: z.string().trim().min(1).max(40).default('English'), seed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) });

async function owner(request: Request) {
  const { user } = await authenticatedClient(request);
  if (!isPlatformAdmin(user)) throw new Error('OWNER_REQUIRED');
  return user;
}
export async function GET(request: Request) {
  try { await owner(request); const db = adminClient(); const [platform, personal] = await Promise.all([db.from(voices).select('*').order('created_at', { ascending: false }), db.from("comfyTR_user_voices").select('*').order('created_at', { ascending: false })]); if (platform.error) throw platform.error; if (personal.error) throw personal.error; return Response.json({ voices: [...(platform.data ?? []).map(voice => ({ ...voice, scope: "platform" })), ...(personal.data ?? []).map(voice => ({ ...voice, scope: "personal" }))].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)) }, { headers: { 'Cache-Control': 'private, no-store' } }); }
  catch (error) { return Response.json({ error: error instanceof Error && error.message === 'OWNER_REQUIRED' ? 'Owner access required.' : 'Voice library is unavailable.' }, { status: 403 }); }
}
export async function POST(request: Request) {
  try {
    const user = await owner(request);
    if (request.headers.get('origin') !== requestOrigin(request)) return Response.json({ error: 'Same-origin requests required.' }, { status: 403 });
    const input = schema.parse(await request.json());
    const db = adminClient();
    const tags = await generateVoiceTags(input.voiceDescription, user.id);
    const { data: voice, error } = await db.from(voices).insert({ name: input.name, voice_description: input.voiceDescription, sample_text: input.sampleText, language: input.language, seed: input.seed, tags }).select('*').single();
    if (error || !voice) throw error ?? new Error('Voice record could not be created.');
    const state = initialVastVoiceState(voice.id);
    const { error: queueError } = await db.from(voices).update({ runpod_job_id: state, status: 'queued' }).eq('id', voice.id);
    if (queueError) throw queueError;
    return Response.json({ voice: { ...voice, runpod_job_id: state, status: 'queued' } }, { status: 202 });
  } catch (error) { return Response.json({ error: error instanceof z.ZodError ? 'Enter a name, voice description, sample text, and seed.' : error instanceof Error ? error.message : 'Voice creation failed.' }, { status: 400 }); }
}
