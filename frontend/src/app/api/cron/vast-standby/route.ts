import { maintainVastModelPreparation } from "@/lib/server/vast-model-preparation";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    const checked = await maintainVastModelPreparation();
    return Response.json(checked, { status: checked.status === "disabled" ? 410 : checked.status === "unavailable" ? 503 : 200, headers });
  } catch {
    console.error("Vast model-storage check failed");
    return Response.json({ status: "unavailable", mode: "model_storage", error: "Model-storage check unavailable." }, { status: 503, headers });
  }
}
