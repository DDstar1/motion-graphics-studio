import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { adminClient } from "./admin.ts";
import { ACTIVITY_PAGES, type ActivityPage } from "../site-activity.ts";

// A separate PRIVATE Supabase Storage bucket. Our public video R2 bucket must
// never hold account identifiers or visitor records.
export const SITE_ACTIVITY_BUCKET = "weavemotion-site-activity";
export const activityInput = z
  .object({
    visitor: z.uuid(),
    session: z.uuid(),
    page: z.enum(ACTIVITY_PAGES),
    referrer: z
      .string()
      .max(253)
      .regex(/^[a-z0-9.-]*$/i),
    device: z.enum(["mobile", "desktop"]),
  })
  .strict();
export type Visit = {
  firstAt: string;
  lastAt: string;
  page: ActivityPage;
  referrer: string;
  device: string;
  accountId: string | null;
  visitor: string;
};
const bucket = () => adminClient().storage.from(SITE_ACTIVITY_BUCKET);
const missing = (error: { statusCode?: string | number } | null) =>
  Number(error?.statusCode) === 404;

export async function readActivity<T>(key: string): Promise<T | null> {
  const { data, error } = await bucket().download(key);
  if (missing(error)) return null;
  if (error || !data || data.size > 8192)
    throw new Error("Visitor storage unavailable");
  return JSON.parse(await data.text()) as T;
}
async function putActivity(key: string, value: unknown, upsert = true) {
  const { error } = await bucket().upload(key, JSON.stringify(value), {
    contentType: "application/json",
    upsert,
    cacheControl: "0",
  });
  if (error && !(Number(error.statusCode) === 409 && !upsert))
    throw new Error("Visitor storage unavailable");
}
export async function recordActivity(
  input: z.infer<typeof activityInput>,
  accountId: string | null,
  now = new Date(),
) {
  const at = now.toISOString(),
    day = at.slice(0, 10);
  const visitor = createHash("sha256").update(input.visitor).digest("hex");
  const key = `days/${day}/${visitor}.${input.session}.json`;
  const previous = await readActivity<Visit>(key);
  const visit: Visit = {
    firstAt: previous?.firstAt ?? at,
    lastAt: at,
    page: input.page,
    referrer: previous?.referrer || input.referrer,
    device: input.device,
    accountId: accountId ?? previous?.accountId ?? null,
    visitor,
  };
  await putActivity(key, visit);
  if (accountId)
    await putActivity(`accounts/${accountId}.json`, { lastAt: at });
  await putActivity("started.json", { at }, false);
}

type ActivityObject = {
  name: string;
  updated_at?: string | null;
  created_at?: string | null;
  id?: string | null;
};
async function listActivity(prefix: string, max: number) {
  const all: ActivityObject[] = [];
  for (let offset = 0; offset < max; offset += 1000) {
    const { data, error } = await bucket().list(prefix, {
      limit: Math.min(1000, max - offset),
      offset,
      sortBy: { column: "name", order: "asc" },
    });
    if (error) throw new Error("Visitor storage unavailable");
    all.push(...(data ?? []));
    if ((data?.length ?? 0) < Math.min(1000, max - offset))
      return { rows: all, partial: false };
  }
  return { rows: all, partial: true };
}
export async function siteAudience(days: number, now = new Date()) {
  const dayNames = Array.from({ length: days }, (_, i) =>
    new Date(now.getTime() - (days - 1 - i) * 86400000)
      .toISOString()
      .slice(0, 10),
  );
  const daily: { day: string; visits: number; visitors: number }[] = [];
  const browsers = new Set<string>();
  const objects: { key: string; at: string }[] = [];
  let partial = false;
  // Bound concurrency and total listings; never expose bucket listing publicly.
  for (let i = 0; i < dayNames.length; i += 5) {
    const batch = await Promise.all(
      dayNames
        .slice(i, i + 5)
        .map(async (day) => ({
          day,
          ...(await listActivity(`days/${day}`, 5000)),
        })),
    );
    for (const day of batch) {
      const rows = day.rows.filter((row) =>
        /^[a-f0-9]{64}\.[a-f0-9-]{36}\.json$/.test(row.name),
      );
      const unique = new Set(rows.map((row) => row.name.split(".")[0]));
      unique.forEach((id) => browsers.add(id));
      partial ||= day.partial;
      daily.push({ day: day.day, visits: rows.length, visitors: unique.size });
      objects.push(
        ...rows.map((row) => ({
          key: `days/${day.day}/${row.name}`,
          at: row.updated_at ?? row.created_at ?? day.day,
        })),
      );
    }
  }
  const [accounts, started] = await Promise.all([
    listActivity("accounts", 20000),
    readActivity<{ at: string }>("started.json"),
  ]);
  const lastSeen: Record<string, string> = {};
  for (const row of accounts.rows)
    if (/^[a-f0-9-]{36}\.json$/.test(row.name))
      lastSeen[row.name.slice(0, -5)] = row.updated_at ?? row.created_at ?? "";
  objects.sort((a, b) => b.at.localeCompare(a.at));
  const latest: Visit[] = [];
  for (let i = 0; i < Math.min(objects.length, 50); i += 10) {
    const visits = await Promise.all(
      objects
        .slice(i, Math.min(i + 10, 50))
        .map((row) => readActivity<Visit>(row.key)),
    );
    latest.push(...visits.filter((row): row is Visit => Boolean(row)));
  }
  return {
    startedAt: started?.at ?? null,
    visitors: browsers.size,
    visits: objects.length,
    daily,
    latest,
    lastSeen,
    partial: partial || accounts.partial,
  };
}
