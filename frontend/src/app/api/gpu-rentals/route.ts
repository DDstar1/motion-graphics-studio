import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { adminClient } from "@/lib/server/admin";
import {
  attachGpuRental,
  GPU_RENTALS,
  reconcileGpuRental,
} from "@/lib/server/gpu-rentals";
import { dedicatedGpuQuote } from "@/lib/server/vast-render";
import { ensureStarterCredit } from "@/lib/server/starter-credit";
import { isPlatformAdmin } from "@/lib/server/billing-access";

const inputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("quote"),
    fast: z.boolean(),
    profile: z.enum(["standard", "enhanced"]).default("standard"),
  }),
  z.object({
    action: z.literal("attach"),
    rentalId: z.uuid(),
    jobId: z.uuid(),
    story: z.boolean().optional(),
  }),
  z.object({ action: z.literal("release"), rentalId: z.uuid() }),
]);
const fields = "id,profile,fast,hourly_cents,status,idle_since,current_job";

export async function GET(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const { data, error } = await adminClient()
      .from(GPU_RENTALS)
      .select(fields)
      .eq("owner_id", user.id)
      .in("status", ["active", "releasing"])
      .maybeSingle();
    if (error) throw error;
    return Response.json(
      { rental: data },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json(
      { error: "Unable to read your GPU rental." },
      { status: 401 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const input = inputSchema.parse(await request.json());
    const db = adminClient();
    if (input.action === "quote") {
      await ensureStarterCredit(user.id);
      const wallet = await db
        .from("comfyTR_wallets")
        .select("balance_cents")
        .eq("owner_id", user.id)
        .maybeSingle();
      if (wallet.error) throw wallet.error;
      const live = await db
        .from(GPU_RENTALS)
        .select(
          "id,profile,fast,hourly_cents,status,idle_since,current_job,hold_cents",
        )
        .eq("owner_id", user.id)
        .in("status", ["active", "releasing"])
        .maybeSingle();
      if (live.error) throw live.error;
      if (
        live.data &&
        (live.data.status !== "active" || live.data.profile !== input.profile)
      )
        throw new Error("Finish or release your existing GPU rental first.");
      let rental = live.data;
      let startupMessage = "Your rented GPU is already allocated.";
      if (!rental) {
        const choice = await dedicatedGpuQuote(input.profile, input.fast);
        if (!choice)
          throw new Error(
            "No eligible GPU is available at this rate. Please try again shortly.",
          );
        startupMessage = choice.volume
          ? "Models are already on this GPU, so setup is shorter. Setup time is billed."
          : "Setup is billed: the GPU downloads the software and models first.";
        if (choice.startupMedianMs)
          startupMessage += ` Usually about ${Math.max(1, Math.round(choice.startupMedianMs / 60000))} min here.`;
        const quoted = await db
          .from(GPU_RENTALS)
          .insert({
            owner_id: user.id,
            profile: input.profile,
            fast: input.fast,
            hourly_cents: Number(
              (Number(choice.offer.dph_total) * 100).toFixed(8),
            ),
            choice,
          })
          .select(
            "id,profile,fast,hourly_cents,status,idle_since,current_job,hold_cents",
          )
          .single();
        if (quoted.error) throw quoted.error;
        rental = quoted.data;
      }
      return Response.json({
        rental,
        startupMessage,
        balanceCents: Number(wallet.data?.balance_cents ?? 0),
        requiredCents: isPlatformAdmin(user) ? 0 : Math.max(
          0,
          Math.ceil(Number(rental!.hourly_cents)) -
            (rental!.idle_since
              ? Math.max(
                  0,
                  Number(rental!.hold_cents) -
                    Math.ceil(
                      ((Date.now() - Date.parse(rental!.idle_since)) *
                        Number(rental!.hourly_cents)) /
                        3600000,
                    ),
                )
              : 0),
        ),
      });
    }
    const owned = await db
      .from(GPU_RENTALS)
      .select("id")
      .eq("id", input.rentalId)
      .eq("owner_id", user.id)
      .single();
    if (owned.error || !owned.data)
      return Response.json({ error: "Rental unavailable." }, { status: 404 });
    if (input.action === "release") {
      const release = await db.rpc("comfyTR_release_gpu_rental", {
        rental_uuid: input.rentalId,
        owner_uuid: user.id,
      });
      if (release.error) throw release.error;
      await reconcileGpuRental(input.rentalId);
    } else {
      await attachGpuRental(user.id, input.rentalId, input.jobId, input.story);
    }
    return Response.json({ ok: true });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "The rental request could not be completed.";
    const missing = message.match(/INSUFFICIENT_FUNDS:(\d+)/);
    return Response.json(
      {
        error: missing
          ? `Add $${(Number(missing[1]) / 100).toFixed(2)} to your wallet to continue.`
          : message,
      },
      { status: missing ? 402 : 409 },
    );
  }
}
