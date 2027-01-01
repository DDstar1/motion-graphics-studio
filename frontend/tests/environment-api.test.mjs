import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

let sequence = 0;
async function fixture(options = {}) {
  let calls = 0;
  const key = `envApi${sequence++}`;
  globalThis[key] = {
    authenticatedClient: async () => {
      if (options.authError) throw Error("AUTH_REQUIRED");
      return { user: { email: options.nonOwner ? "customer" : "owner" } };
    },
    isPlatformAdmin: (user) => user.email === "owner",
    requestOrigin: (request) => new URL(request.url).origin,
    environmentControl: async (method, body) => {
      calls++;
      if (options.failure) throw Error("PRIVATE_VALUE");
      if (method === "POST") {
        assert.deepEqual(body, { version: "v1", changes: { KEY: "new-secret" } });
        return { status: 202, data: { job: { status: "running" } } };
      }
      return { status: 200, data: { version: "v1", variables: [{ name: "KEY", configured: true, editable: true }] } };
    },
  };
  const raw = ts.transpileModule(
    await readFile(new URL("../src/app/api/admin/environment/route.ts", import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
  ).outputText.replace(/import\s+\{([^}]+)\}\s+from\s+["'][^"']+["'];?/g, (_source, names) => `const {${names}}=globalThis.${key};`);
  const api = await import(`data:text/javascript;base64,${Buffer.from(raw).toString("base64")}#${key}`);
  try {
    const method = options.write ? "PATCH" : "GET";
    const request = new Request("https://www.weavemotion.xyz/api/admin/environment", {
      method,
      headers: options.write ? { Origin: options.foreign ? "https://attacker.test" : "https://www.weavemotion.xyz", "Content-Type": "application/json" } : {},
      ...(options.write ? { body: JSON.stringify({ version: "v1", changes: { KEY: "new-secret" } }) } : {}),
    });
    const result = await api[method](request);
    return { status: result.status, headers: result.headers, body: await result.json(), calls };
  } finally { delete globalThis[key]; }
}

test("signed-out and non-owner requests cannot read or write environments", async () => {
  for (const write of [false, true]) for (const [flags, status] of [[{ authError: true }, 401], [{ nonOwner: true }, 403]]) {
    const result = await fixture({ ...flags, write });
    assert.equal(result.status, status);
    assert.equal(result.calls, 0);
    assert.match(result.headers.get("cache-control"), /no-store/);
  }
});

test("foreign-origin writes cannot reach the controller", async () => {
  const result = await fixture({ write: true, foreign: true });
  assert.equal(result.status, 403);
  assert.equal(result.calls, 0);
});

test("owner reads metadata and submits checked restarts", async () => {
  const read = await fixture();
  assert.equal(read.status, 200);
  assert.equal(read.body.variables[0].value, undefined);
  const write = await fixture({ write: true });
  assert.equal(write.status, 202);
  assert.equal(write.body.job.status, "running");
});

test("controller failures do not expose secrets or host details", async () => {
  const result = await fixture({ failure: true });
  assert.equal(result.status, 503);
  assert.doesNotMatch(JSON.stringify(result.body), /PRIVATE_VALUE|\/opt\/|\.env/);
});
