import "server-only";
import { requestOrigin } from "@/lib/request-origin";
import OpenAI from "openai";
import { after } from "next/server";
import { enqueueDirectorJob, processDirectorJob, directorJobError } from "@/lib/server/director-jobs";
import {
  directorInputSchema,
  checkDirectorInput,
} from "@/lib/director-contract";
import { ZodError } from "zod";
import { runDirector } from "@/lib/server/director";
import { CREDITS_EXHAUSTED_MESSAGE, isOpenAIFundingError } from "@/lib/credit-support";
import { openAIUsage, recordUsage } from "@/lib/server/generation-usage";
import { authenticatedUser } from "@/lib/server/render-auth";
import { prepareNarrationPlan } from "@/lib/server/narration-plan";
import { adminClient } from "@/lib/server/admin";

import { enqueuePlanningJob, processPlanningJob } from "@/lib/server/planning-jobs";

export const runtime = "nodejs";
export const maxDuration = 540;
const busy = new Set<string>();

const FIELD_LABELS: Record<string, string> = {
  "project.story": "Story",
  "project.title": "Title",
  "project.style": "Style",
  "project.clips": "Clips",
  "project.referenceIds": "References",
  "references": "References",
};

function friendlyValidationError(error: unknown): string {
  if (error instanceof Error && !(error instanceof ZodError) && error.name !== "SyntaxError")
    return error.message;
  if (error instanceof ZodError) {
    const issue = error.issues[0];
    if (!issue) return "Invalid project request.";
    const path = issue.path.join(".");
    const label = FIELD_LABELS[path] ?? path;
    const max = (issue as { maximum?: number }).maximum;
    if (issue.code === "too_big" && (issue as { type?: string }).type === "array")
      return `Too many ${label.toLowerCase()} (max ${max}).`;
    if (issue.code === "too_big")
      return `${label} is too long (max ${max?.toLocaleString()} characters).`;
    if (issue.code === "too_small" && (issue as { type?: string }).type === "array")
      return `At least one ${label.toLowerCase()} is required.`;
    if (issue.code === "too_small" && (issue as { type?: string }).type === "string")
      return `${label} cannot be empty.`;
    return `${label}: ${issue.message}`;
  }
  return "Could not read the project. Try refreshing the page.";
}
const recent = new Map<string, number>();

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const url = new URL(requestOrigin(request));
  if (!origin || origin !== url.origin)
    return Response.json(
      { error: "Same-origin requests required." },
      { status: 403 },
    );
  const local =
    process.env.NODE_ENV === "development" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  let owner = "local-development";
  if (!local || request.headers.has("authorization")) {
    if (!request.headers.get("authorization"))
      return Response.json(
        { error: "Sign in to use the writing assistant." },
        { status: 401 },
      );
    try {
      owner = (await authenticatedUser(request)).id;
    } catch {
      return Response.json(
        { error: "Your session expired. Sign in again." },
        { status: 401 },
      );
    }
  }
  let input;
  let confirmedAudio = false;
  let approvedNarration: string | undefined;
  try {
    const body = await request.text();
    if (Buffer.byteLength(body) > 500000)
      return Response.json(
        { error: "Project is too large for one request." },
        { status: 413 },
      );
    const payload = JSON.parse(body);
    confirmedAudio = payload.confirmedAudio === true;
    approvedNarration = typeof payload.approvedNarration === "string" ? payload.approvedNarration : undefined;
    input = directorInputSchema.parse(payload);
    delete input.project.narrationBeats;
    if (input.action === "plan" && input.project.kind === "narration") input.project.clips = [];
    checkDirectorInput(input);
    for (const reference of input.references) {
      const image = new URL(reference.url);
      const storage = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const isStorage =
        storage &&
        image.origin === new URL(storage).origin &&
        image.pathname.startsWith(
          "/storage/v1/object/public/comfytr-reference-images/",
        );
      // Accept only this deployment's media host and reference image prefix.
      const mediaBase = process.env.NEXT_PUBLIC_MEDIA_R2_PUBLIC_URL ?? process.env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL;
      const publicRoot = mediaBase ? new URL(mediaBase.endsWith("/") ? mediaBase : mediaBase + "/") : undefined;
      const isR2Media = publicRoot && image.origin === publicRoot.origin &&
        image.pathname.startsWith(publicRoot.pathname + "references/");
      if (
        image.protocol !== "https:" ||
        (!isStorage && !isR2Media && image.hostname !== "images.unsplash.com")
      )
        throw new Error("Reference images must come from your library.");
    }
  } catch (error) {
    return Response.json(
      { error: friendlyValidationError(error) },
      { status: 400 },
    );
  }
  // Revisions are durable jobs; only initial story planning uses the synchronous path.
  if (input.action === "revise" && owner !== "local-development") {
    try {
      const job = await enqueueDirectorJob(owner, input);
      after(() => processDirectorJob(job.id).catch(() => console.error("Director job deferred for recovery", job.id)));
      return Response.json({ job: { id: job.id, clip_id: job.clip_id, status: job.status } }, { status: 202 });
    } catch (error) {
      const message = directorJobError(error);
      return Response.json({ error: message }, { status: message.includes("already running") ? 409 : 400 });
    }
  }
  // Check and reserve together after the asynchronous body read.
  if (busy.has(owner) || Date.now() - (recent.get(owner) ?? 0) < 10000)
    return Response.json(
      { error: "Please wait before starting another prompt request." },
      { status: 429 },
    );
  busy.add(owner);
  recent.set(owner, Date.now());
  for (const [id, time] of recent)
    if (Date.now() - time > 60000) recent.delete(id);
  const usageId = crypto.randomUUID();
  const observability = {
    ...(owner === "local-development" ? {} : { distinctId: owner }),
    sessionId: input.project.id,
    traceId: crypto.randomUUID(),
  };
  const usageRow: Record<string, unknown> = { id: usageId, owner_id: owner === 'local-development' ? null : owner,
    project_id: input.project.id, provider: 'openai', action: input.action };
  await recordUsage({ ...usageRow, status: 'started' });
  try {
    if (input.action === "plan" && owner !== "local-development") {
      if (input.project.kind === "narration") {
        // Trust the DB as the authoritative source for project kind.
        // Client state can be stale (e.g. cached from a previous narration project
        // kind), causing narration preflight to run against a non-narration project.
        const { data: kindRow } = await adminClient()
          .from("comfyTR_projects")
          .select("project_kind")
          .eq("id", input.project.id)
          .eq("owner_id", owner)
          .maybeSingle();
        if (kindRow?.project_kind !== "narration") {
          input.project.kind = (kindRow?.project_kind ?? "scene") as "scene" | "idea" | "narration";
        }
      }
      if (input.project.kind === "narration") {
        await prepareNarrationPlan(owner, input, confirmedAudio, approvedNarration, true, undefined, observability);
      }
      const job = await enqueuePlanningJob(owner, input, approvedNarration);
      after(() => processPlanningJob(job.id).catch(() => console.error("Planning deferred for recovery", job.id)));
      await recordUsage({ ...usageRow, status: 'completed', completed_at: new Date().toISOString() });
      return Response.json({ job: { id: job.id, clip_id: null, action: "plan", status: job.status } }, { status: 202 });
    }
    const output = await runDirector(input, observability, request.signal, async response => {
      Object.assign(usageRow, openAIUsage(response));
      await recordUsage({ ...usageRow, status: 'started' });
    });
    await recordUsage({ ...usageRow, status: 'completed', completed_at: new Date().toISOString() });
    return Response.json(output);
  } catch (error) {
    if (error instanceof Error && "narrationEstimate" in error) {
      // Extraction completed, but no narration purchase or Director plan began.
      recent.delete(owner);
      await recordUsage({ ...usageRow, status: 'completed', completed_at: new Date().toISOString() });
      return Response.json({ narrationEstimate: error.narrationEstimate }, { status: 409 });
    }
    await recordUsage({ ...usageRow, status: 'failed', completed_at: new Date().toISOString() });
    if (isOpenAIFundingError(error))
      return Response.json({ error: CREDITS_EXHAUSTED_MESSAGE }, { status: 402 });
    if (error instanceof OpenAI.APIError) {
      if (process.env.NODE_ENV === "development") {
        console.error("Director provider failure", {
          type: error.name,
          status: error.status,
          code: error.code,
          requestId: error.requestID,
        });
      }
      // Do not send provider request bodies, prompts or credentials to logs or clients.
      const status = error.status === 429 ? 429 : 502;
      return Response.json(
        {
          error:
            error.status === 401
              ? "OpenAI rejected CHATGPT_KEY. Check the server environment."
              : error.code === "credit_balance_exhausted"
                ? "The OpenAI API account has no credits remaining. Add API credits to the account associated with CHATGPT_KEY, then retry."
                : error.status === 429
                  ? "OpenAI quota or rate limit reached. Try again later."
                  : `OpenAI could not complete this request (HTTP ${error.status ?? "unknown"}). Check model and skill access.`,
        },
        { status },
      );
    }
    return Response.json(
      {
        error:
          error instanceof Error &&
          error.name !== "ZodError" &&
          error.name !== "SyntaxError"
            ? error.message
            : "The model returned an invalid prompt. Your previous version is unchanged; please retry.",
      },
      { status: 502 },
    );
  } finally {
    busy.delete(owner);
  }
}
