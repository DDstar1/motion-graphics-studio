import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient } from "./admin.ts";
import { siteAudience } from "./site-activity.ts";
import type { AudienceData, AudienceGeneration } from "../admin-audience.ts";

type Row = Record<string, unknown>;
async function rows(
  db: SupabaseClient,
  table: string,
  fields: string,
  filter?: { field: string; value: string },
) {
  const all: Row[] = [];
  for (let offset = 0; offset < 20000; offset += 1000) {
    let query = db
      .from(table)
      .select(fields)
      .order("id", { ascending: true })
      .range(offset, offset + 999);
    if (filter) query = query.eq(filter.field, filter.value);
    const { data, error } = await query;
    if (error) throw new Error("Account data unavailable");
    all.push(...((data ?? []) as unknown as Row[]));
    if ((data?.length ?? 0) < 1000) return { data: all, partial: false };
  }
  return { data: all, partial: true };
}
const str = (row: Row, key: string) =>
  typeof row[key] === "string" ? (row[key] as string) : "";
const cache = new Map<number, { at: number; promise: Promise<AudienceData> }>();
export function adminAudience(days: number) {
  const existing = cache.get(days);
  if (existing && Date.now() - existing.at < 30000) return existing.promise;
  const promise = loadAdminAudience(days).catch((error) => {
    cache.delete(days);
    throw error;
  });
  cache.set(days, { at: Date.now(), promise });
  return promise;
}
export async function loadAdminAudience(days: number): Promise<AudienceData> {
  const db = adminClient();
  const [profiles, projects, versions, wallets, usage, trafficResult] =
    await Promise.all([
      rows(
        db,
        "comfyTR_custom_users",
        "id,email,full_name,auth_provider,created_at",
      ),
      rows(db, "comfyTR_projects", "id,owner_id,title,created_at", {
        field: "project_kind",
        value: "motion_graphics",
      }),
      rows(
        db,
        "comfyTR_motion_graphics_versions",
        "id,project_id,owner_id,revision,status,created_at",
      ),
      // Wallets have owner_id, not id.
      db.from("comfyTR_wallets").select("owner_id,balance_cents").limit(20000),
      rows(
        db,
        "comfyTR_generation_usage",
        "id,owner_id,project_id,provider,model,action,status,created_at",
      ),
      siteAudience(days).then(
        (data) => ({ data, error: false }),
        () => ({ data: null, error: true }),
      ),
    ]);
  if (wallets.error) throw new Error("Account balances unavailable");
  const warnings: string[] = [];
  if (trafficResult.error)
    warnings.push(
      "Visitor tracking is temporarily unavailable. Account and generation data is still shown.",
    );
  const traffic = trafficResult.data ?? {
    startedAt: null,
    visitors: 0,
    visits: 0,
    daily: [],
    latest: [],
    lastSeen: {},
    partial: false,
  };
  const titles = new Map(
    projects.data.map((row) => [
      str(row, "id"),
      str(row, "title") || "Untitled project",
    ]),
  );
  const motionUsage = usage.data.filter(
    (row) =>
      titles.has(str(row, "project_id")) ||
      (!str(row, "project_id") && /^motion[_-]/.test(str(row, "action"))),
  );
  const creators = new Set(
    [...versions.data, ...motionUsage].map((row) => str(row, "owner_id")),
  );
  const balances = new Map(
    (wallets.data ?? []).map((row) => [
      row.owner_id as string,
      row.balance_cents as number,
    ]),
  );
  const accounts = profiles.data
    .map((row) => {
      const id = str(row, "id"),
        owned = versions.data.filter((version) => version.owner_id === id);
      const projectCount = projects.data.filter(
        (project) => project.owner_id === id,
      ).length;
      return {
        id,
        email: str(row, "email"),
        name: str(row, "full_name") || "Unnamed account",
        provider: str(row, "auth_provider") || "Unknown",
        registeredAt: str(row, "created_at"),
        lastSeen: traffic.lastSeen[id] || null,
        balanceCents: balances.get(id) ?? null,
        projects: projectCount,
        videos: owned.length,
        completed: owned.filter((version) => version.status === "completed")
          .length,
        hasActivity:
          projectCount > 0 || creators.has(id) || Boolean(traffic.lastSeen[id]),
      };
    })
    // Enforce application scope on the server, before returning any profiles
    // or balances. Shared-auth registration alone is not Weavemotion membership.
    .filter((account) => account.hasActivity)
    .sort((a, b) => b.registeredAt.localeCompare(a.registeredAt));
  const cutoff = Date.now() - days * 86400000;
  const generations: AudienceGeneration[] = [
    ...versions.data.map((row) => ({
      id: str(row, "id"),
      accountId: str(row, "owner_id"),
      project: titles.get(str(row, "project_id")) || "Motion project",
      type: "video" as const,
      provider: "Render worker",
      model: "",
      action: `Video version ${row.revision}`,
      status: str(row, "status"),
      createdAt: str(row, "created_at"),
    })),
    ...motionUsage.map((row) => ({
      id: str(row, "id"),
      accountId: str(row, "owner_id"),
      project: titles.get(str(row, "project_id")) || "Motion project",
      type: "operation" as const,
      provider: str(row, "provider"),
      model: str(row, "model"),
      action: str(row, "action"),
      status: str(row, "status"),
      createdAt: str(row, "created_at"),
    })),
  ]
    .filter((row) => new Date(row.createdAt).getTime() >= cutoff)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const partial =
    [profiles, projects, versions, usage].some((result) => result.partial) ||
    (wallets.data?.length ?? 0) >= 20000 ||
    traffic.partial;
  return {
    asOf: new Date().toISOString(),
    days,
    partial,
    warnings,
    totals: {
      accounts: accounts.length,
      activeAccounts: accounts.filter((row) => row.hasActivity).length,
      creators: creators.size,
      projects: projects.data.length,
      videos: versions.data.length,
      completed: versions.data.filter((row) => row.status === "completed")
        .length,
    },
    accounts,
    generations,
    traffic: {
      startedAt: traffic.startedAt,
      visitors: traffic.visitors,
      visits: traffic.visits,
      daily: traffic.daily,
      latest: traffic.latest,
      partial: traffic.partial,
    },
  };
}
