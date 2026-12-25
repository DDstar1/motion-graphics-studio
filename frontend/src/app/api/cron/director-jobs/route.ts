import { recoverDialogueJobs } from "@/lib/server/dialogue-jobs";
import { after } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { recoverDirectorJobs } from "@/lib/server/director-jobs";
import { recoverDirectorBatches } from "@/lib/server/director-batches";

import { recoverPlanningJobs } from "@/lib/server/planning-jobs";

export const runtime = "nodejs";
export const maxDuration = 540;
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const given = Buffer.from(request.headers.get("authorization") ?? "");
    const expected = Buffer.from(`Bearer ${secret}`);
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  // This endpoint can only recover previously authorized jobs; it cannot create work.
  after(async () => { await Promise.allSettled([recoverDirectorJobs(), recoverPlanningJobs(), recoverDirectorBatches(), recoverDialogueJobs()]); });
  return Response.json({ status: "recovery scheduled" });
}
