import { requestOrigin } from "@/lib/request-origin";
import { z } from 'zod';
import { authenticatedClient } from '@/lib/server/render-auth';
import { isPlatformAdmin } from '@/lib/server/billing-access';
import { adminClient } from '@/lib/server/admin';
import { advanceVastVoice, type VoiceRow } from '@/lib/server/vast-voice';
import { isR2Media, publicMediaUrl, signedMediaUrl } from '@/lib/server/video-storage';
import { USER_VOICE_BUCKET, USER_VOICES_TABLE } from '@/app/api/user-voices/shared';

export const runtime = 'nodejs';
// A Vast voice is generated after the status response, within this request.
export const maxDuration = 300;
const voices = 'comfyTR_platform_voices';
const tagsSchema = z.object({ tags: z.array(z.string().trim().min(1).max(32)).min(1).max(12) });

async function owner(request: Request) {
  const { user } = await authenticatedClient(request);
  if (!isPlatformAdmin(user)) throw new Error('OWNER_REQUIRED');
}

export async function GET(request: Request, context: { params: Promise<{ voiceId: string }> }) {
  try {
    await owner(request);
    const { voiceId } = await context.params; const db = adminClient();
    const { data: platformVoice, error: platformError } = await db.from(voices).select('*').eq('id', voiceId).maybeSingle();
    if (platformError) throw platformError;
    if (platformVoice) {
      const voice = platformVoice.runpod_job_id && ['queued', 'running'].includes(platformVoice.status)
        ? await advanceVastVoice(db, platformVoice as VoiceRow)
        : platformVoice;
      const audioUrl = voice.status === 'ready' && voice.storage_path
        ? (isR2Media(voice.storage_path) ? await publicMediaUrl(voice.storage_path) : db.storage.from('comfytr-platform-voices').getPublicUrl(voice.storage_path).data.publicUrl)
        : undefined;
      return Response.json({ voice, audioUrl });
    }
    const { data: personalVoice, error: personalError } = await db.from(USER_VOICES_TABLE).select('*').eq('id', voiceId).maybeSingle();
    if (personalError) throw personalError;
    if (!personalVoice) return Response.json({ error: 'Voice not found.' }, { status: 404 });
    const target = { table: USER_VOICES_TABLE, bucket: USER_VOICE_BUCKET };
    const voice = personalVoice.runpod_job_id && ['queued', 'running'].includes(personalVoice.status)
      ? await advanceVastVoice(db, personalVoice as VoiceRow, target)
      : personalVoice;
    const path = voice.elevenlabs_sync_status === 'ready'
      ? voice.elevenlabs_preview_storage_path ?? voice.storage_path
      : voice.storage_path;
    let audioUrl: string | undefined;
    if (voice.status === 'ready' && path) {
      if (isR2Media(path)) audioUrl = await signedMediaUrl(path);
      else {
        const { data, error } = await db.storage.from(USER_VOICE_BUCKET).createSignedUrl(path, 3600);
        if (error) throw error;
        audioUrl = data.signedUrl;
      }
    }
    return Response.json({ voice, audioUrl });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : 'Voice status could not be read.' }, { status: 502 }); }
}

export async function PATCH(request: Request, context: { params: Promise<{ voiceId: string }> }) {
  try {
    await owner(request);
    if (request.headers.get('origin') !== requestOrigin(request)) return Response.json({ error: 'Same-origin requests required.' }, { status: 403 });
    const { voiceId } = await context.params;
    const parsed = tagsSchema.parse(await request.json());
    const tags = [...new Set(parsed.tags.map((tag) => tag.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim().replace(/\s+/g, '-')).filter(Boolean))];
    if (!tags.length) return Response.json({ error: 'Add at least one valid tag.' }, { status: 400 });
    const { data, error } = await adminClient().from(voices).update({ tags }).eq('id', voiceId).select('*').single();
    if (error || !data) throw error ?? new Error('Voice not found.');
    return Response.json({ voice: data });
  } catch (error) { return Response.json({ error: error instanceof z.ZodError ? 'Use one to twelve short tags.' : error instanceof Error ? error.message : 'Voice tags could not be saved.' }, { status: 400 }); }
}
