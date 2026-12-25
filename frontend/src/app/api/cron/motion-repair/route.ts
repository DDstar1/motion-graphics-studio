import { type NextRequest } from "next/server";

export async function POST(request: NextRequest) {
  // Verify cron signature (if using Vercel cron)
  if (process.env.CRON_SECRET) {
    const authHeader = request.headers.get("authorization");
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
      return new Response("Unauthorized", { status: 401 });
    }
  }

  try {
    // Run up to 3 repairs per cron invocation (10 min timeout total)
    const results = [];
    for (let i = 0; i < 3; i++) {
      const repairRes = await fetch(new URL("/api/motion-graphics/repair", request.url), {
        method: "POST",
        signal: AbortSignal.timeout(90_000),
      });
      const data = await repairRes.json() as any;
      results.push(data);
      if (!data.worked) break;
    }

    return Response.json({ success: true, repairsAttempted: results.length, results });
  } catch (error) {
    console.error("[motion-repair cron]", error);
    return Response.json({ success: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export const maxDuration = 300;
