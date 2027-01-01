import { test } from "node:test";
import assert from "node:assert/strict";
import { loadAudioModule } from "./helpers/load-audio-module.mjs";

const request = (token) =>
  new Request("https://weavemotion.xyz/api/admin/audience", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
test("admin access checks the current confirmed owner, not unverified claims or metadata", async () => {
  let calls = 0,
    user = null,
    error = null;
  const mod = loadAudioModule("admin-access.ts", {
    "./admin.ts": {
      adminClient: () => ({
        auth: {
          getUser: async (token) => {
            calls++;
            assert.equal(token, "verified-token");
            return { data: { user }, error };
          },
        },
      }),
    },
  });
  assert.equal(await mod.isWeavemotionAdmin(request()), false);
  assert.equal(calls, 0);
  user = {
    email: "other@example.com",
    email_confirmed_at: "today",
    user_metadata: { role: "admin", email: "abhuluimendestiny@gmail.com" },
  };
  assert.equal(await mod.isWeavemotionAdmin(request("verified-token")), false);
  user = { email: "abhuluimendestiny@gmail.com", email_confirmed_at: null };
  assert.equal(await mod.isWeavemotionAdmin(request("verified-token")), false);
  user = { email: "ABHULUIMENDESTINY@GMAIL.COM", email_confirmed_at: "today" };
  assert.equal(await mod.isWeavemotionAdmin(request("verified-token")), true);
  error = { message: "Invalid JWT" };
  assert.equal(await mod.isWeavemotionAdmin(request("verified-token")), false);
  const res = mod.privateAdminResponse({ accounts: [] });
  assert.match(res.headers.get("cache-control"), /no-store/);
  assert.equal(res.headers.get("vary"), "Authorization");
});

test("activity rejects identity injection and deduplicates page changes into one private daily session", async () => {
  const objects = new Map(),
    uploads = [];
  const storage = {
    from(name) {
      assert.equal(name, "weavemotion-site-activity");
      return {
        async download(key) {
          const text = objects.get(key);
          return text
            ? { data: new Blob([text]), error: null }
            : { data: null, error: { statusCode: "404" } };
        },
        async upload(key, text, options) {
          uploads.push({ key, options });
          if (!options.upsert && objects.has(key))
            return { error: { statusCode: "409" } };
          objects.set(key, text);
          return { error: null };
        },
        async list(prefix, { offset, limit }) {
          const data = [...objects.keys()]
            .filter((key) => key.startsWith(prefix + "/"))
            .map((key) => ({
              name: key.slice(prefix.length + 1),
              updated_at: "2026-12-30T12:00:00Z",
            }))
            .sort((a, b) => a.name.localeCompare(b.name))
            .slice(offset, offset + limit);
          return { data, error: null };
        },
      };
    },
  };
  const mod = loadAudioModule("site-activity.ts", {
    "./admin.ts": { adminClient: () => ({ storage }) },
    "../site-activity.ts": {
      ACTIVITY_PAGES: ["/", "/studio", "/guide", "/contact", "/other"],
    },
  });
  const input = {
    visitor: "10000000-0000-4000-8000-000000000001",
    session: "20000000-0000-4000-8000-000000000002",
    page: "/",
    referrer: "google.com",
    device: "mobile",
  };
  assert.equal(
    mod.activityInput.safeParse({ ...input, accountId: "fake-owner" }).success,
    false,
  );
  assert.equal(
    mod.activityInput.safeParse({ ...input, page: "/studio/projects/private" })
      .success,
    false,
  );
  assert.equal(
    mod.activityInput.safeParse({
      ...input,
      referrer: "https://evil/?token=secret",
    }).success,
    false,
  );
  await mod.recordActivity(input, null, new Date("2026-12-30T10:00:00Z"));
  await mod.recordActivity(
    { ...input, page: "/studio" },
    "30000000-0000-4000-8000-000000000003",
    new Date("2026-12-30T11:00:00Z"),
  );
  const data = await mod.siteAudience(7, new Date("2026-12-30T12:00:00Z"));
  assert.equal(data.visits, 1);
  assert.equal(data.visitors, 1);
  assert.equal(data.latest[0].firstAt, "2026-12-30T10:00:00.000Z");
  assert.equal(data.latest[0].page, "/studio");
  assert.equal(
    data.latest[0].accountId,
    "30000000-0000-4000-8000-000000000003",
  );
  assert.equal(data.startedAt, "2026-12-30T10:00:00.000Z");
  assert.equal(data.daily.length, 7);
  assert.equal(Object.keys(data.lastSeen).length, 1);
  assert.equal(data.partial, false);
  assert.ok(
    uploads.every((row) => row.options.contentType === "application/json"),
  );
  assert.ok([...objects.keys()].every((key) => !key.includes(input.visitor)));
});

test("audience returns only Weavemotion users and operations, including visit-only and planning-only users", async () => {
  const tableData = {
    comfyTR_custom_users: [
      {
        id: "a",
        email: "one@example.com",
        full_name: "One",
        created_at: "2026-01-01",
      },
      { id: "b", email: "two@example.com", created_at: "2026-02-01" },
      { id: "c", email: "visitor@example.com", created_at: "2026-02-02" },
      { id: "d", email: "planner@example.com", created_at: "2026-02-03" },
    ],
    comfyTR_projects: [
      {
        id: "p",
        owner_id: "a",
        title: "A project",
        project_kind: "motion_graphics",
      },
    ],
    comfyTR_motion_graphics_versions: [
      {
        id: "v",
        owner_id: "a",
        project_id: "p",
        revision: 1,
        status: "completed",
        created_at: new Date().toISOString(),
      },
    ],
    comfyTR_wallets: [{ owner_id: "a", balance_cents: 345 }],
    comfyTR_generation_usage: [
      {
        id: "u1",
        owner_id: "a",
        project_id: "p",
        action: "motion-plan",
        status: "completed",
        created_at: new Date().toISOString(),
      },
      {
        id: "u2",
        owner_id: "b",
        project_id: "other",
        action: "motion-plan",
        status: "completed",
        created_at: new Date().toISOString(),
      },
      {
        id: "u3",
        owner_id: "d",
        project_id: null,
        action: "motion-brief",
        status: "completed",
        created_at: new Date().toISOString(),
      },
      {
        id: "u4",
        owner_id: "a",
        project_id: "other",
        action: "trade-analysis",
        status: "completed",
        created_at: new Date().toISOString(),
      },
    ],
  };
  const db = {
    from(table) {
      let offset = 0,
        end = 999,
        filter = null;
      const chain = {
        select(fields) {
          assert.doesNotMatch(
            fields,
            /source|manifest|prompt|secret|token|storage_path/,
          );
          return chain;
        },
        order() {
          return chain;
        },
        range(a, b) {
          offset = a;
          end = b;
          return chain;
        },
        eq(k, v) {
          filter = [k, v];
          return chain;
        },
        limit() {
          return chain;
        },
        then(resolve, reject) {
          let data = tableData[table];
          if (filter) data = data.filter((row) => row[filter[0]] === filter[1]);
          return Promise.resolve({
            data: data.slice(offset, end + 1),
            error: null,
          }).then(resolve, reject);
        },
      };
      return chain;
    },
  };
  const mod = loadAudioModule("admin-audience.ts", {
    "./admin.ts": { adminClient: () => db },
    "./site-activity.ts": {
      siteAudience: async () => ({
        lastSeen: { c: new Date().toISOString() },
        visitors: 0,
        visits: 0,
        daily: [],
        latest: [],
        startedAt: null,
        partial: false,
      }),
    },
  });
  const data = await mod.loadAdminAudience(30);
  assert.equal(data.totals.accounts, 3);
  assert.equal(data.totals.activeAccounts, 3);
  assert.equal(data.totals.completed, 1);
  assert.equal(data.generations.length, 3);
  assert.equal(
    data.accounts.find((x) => x.id === "b"),
    undefined,
  );
  assert.deepEqual(data.accounts.map((x) => x.id).sort(), ["a", "c", "d"]);
  assert.ok(data.generations.every((x) => !["u2", "u4"].includes(x.id)));
  assert.equal(data.totals.creators, 2);
  assert.equal(data.accounts.find((x) => x.id === "a").balanceCents, 345);
  assert.equal(data.partial, false);
});

test("account details reject other-app users and never return shared sign-in activity", async () => {
  const own = "10000000-0000-4000-8000-000000000001";
  const other = "20000000-0000-4000-8000-000000000002";
  let lookups = 0;
  const mod = loadAudioModule("../../app/api/admin/accounts/[id]/route.ts", {
    "@/lib/server/admin-access": {
      isWeavemotionAdmin: async () => true,
      privateAdminResponse: (body, status = 200) =>
        Response.json(body, { status }),
    },
    "@/lib/server/admin-audience": {
      adminAudience: async () => ({ accounts: [{ id: own }] }),
    },
    "@/lib/server/admin": {
      adminClient: () => ({
        auth: {
          admin: {
            getUserById: async (id) => {
              lookups++;
              assert.equal(id, own);
              return {
                data: {
                  user: {
                    email_confirmed_at: "today",
                    last_sign_in_at: "other-app-signin",
                  },
                },
                error: null,
              };
            },
          },
        },
      }),
    },
  });
  assert.equal(
    (await mod.GET(request(), { params: Promise.resolve({ id: other }) }))
      .status,
    404,
  );
  assert.equal(lookups, 0);
  const response = await mod.GET(request(), {
    params: Promise.resolve({ id: own }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { confirmed: true });
});
