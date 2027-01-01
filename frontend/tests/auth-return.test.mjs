import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
function load(file) {
  const module = { exports: {} };
  new Function(
    "module",
    "exports",
    ts.transpileModule(
      readFileSync(new URL("../src/lib/" + file, import.meta.url), "utf8"),
      { compilerOptions: { module: ts.ModuleKind.CommonJS } },
    ).outputText,
  )(module, module.exports);
  return module.exports;
}
test("OAuth return paths stay on Weavemotion and discard arbitrary query strings and fragments", () => {
  const { authReturnPath: f } = load("auth-return.ts");
  for (const path of [
    "https://stratvault.xyz",
    "//evil.example",
    "/\\evil.example",
    "/admin\n/else",
    "/administer",
    null,
  ])
    assert.equal(f(path), "/studio");
  assert.equal(
    f("/studio/projects/123?tab=clips&access_token=secret#secret"),
    "/studio/projects/123?tab=clips",
  );
  assert.equal(f("/admin?next=https://evil.example"), "/admin");
});
test("visitor tracking buckets project URLs and excludes auth/admin routes", () => {
  const { activityPage: f } = load("site-activity.ts");
  assert.equal(f("/studio/projects/private-id"), "/studio");
  for (const path of [
    "/admin",
    "/admin/accounts",
    "/api/private",
    "/auth/callback",
    "/reset-password",
  ])
    assert.equal(f(path), null);
  assert.equal(f("/guide"), "/guide");
});
