import test from "node:test";
import assert from "node:assert/strict";
import { mapWithAvailableModel } from "../src/lib/speaker-mapping-model.ts";

test("a retired speaker model switches once and reports the rejected model", async () => {
  const reports = [], models = [];
  const result = await mapWithAvailableModel(async model => {
    models.push(model);
    if (models.length === 1) throw { status: 404, code: "model_not_found" };
    return "Grace";
  }, (...args) => reports.push(args));
  assert.equal(result, "Grace");
  assert.deepEqual(models, ["gpt-5.4-mini", "gpt-4.1-mini"]);
  assert.deepEqual(reports, [["gpt-5.4-mini", 404, "model_not_found"]]);
});

test("ambiguous failures do not trigger another provider request", async () => {
  let calls = 0;
  await assert.rejects(mapWithAvailableModel(async () => {
    calls++;
    throw new Error("timeout");
  }, () => {}), /timeout/);
  assert.equal(calls, 1);
});
