import test from "node:test";
import assert from "node:assert/strict";
import { routeVastWorker, restoreVastIdleTimeout } from "../src/lib/server/vast-render.ts";

test("routing resumes stopped endpoints even with positive worker limits, and stops on rejection", async () => {
  process.env.VAST_STANDBY_ENABLED = "false";
  const originalFetch = globalThis.fetch;
  const previous = { ...process.env };
  Object.assign(process.env, { VAST_REQUIRE_MODEL_VOLUME: "false", VASTAI_API_KEY: "test-only", CLIPWEAVE_WORKER_AUTH: "false", VAST_INT8_ENDPOINT_ID: "38350", VAST_INT8_ENDPOINT_NAME: "clipweave-minimax-h3", VAST_INT8_MAX_WORKERS: "3" });
  let endpoint, writes, routed, rejected;
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/comfyTR_vast_volume_budget'))
      return Response.json({ state: { version: 1, known: {}, reservations: {} } });
    if (path.includes("/instances/")) return Response.json({ instances: [] });
    if (path.includes("/autojobs/")) return Response.json({ results: [] });
    if (path.includes("/endptjobs/")) {
      if (options.method === "PUT") {
        const body = JSON.parse(options.body);
        // Vast can reject redundant activation below its $5 activation floor,
        // while ordinary updates/reuse of an already rented worker still work.
        if (endpoint.endpoint_state === "active") assert.equal(body.endpoint_state, undefined);
        writes.push(body);
        return Response.json({ success: !rejected });
      }
      return Response.json({ result: { api_key: "test-routing-key", ...endpoint } });
    }
    if (path === "/route/") {
      assert.ok(endpoint.endpoint_state === "active" || writes.some(write => write.endpoint_state === "active"), "Resume before requesting a worker");
      routed++;
      return Response.json({ request_idx: 123 });
    }
    throw new Error(`Unexpected request ${path}`);
  };
  try {
    for (const state of ["stopped", "suspended", "active"]) {
      endpoint = { endpoint_state: state, max_workers: 1, cold_workers: 0, inactivity_timeout: 7200 };
      writes = []; routed = 0; rejected = false;
      await routeVastWorker("standard", 0);
      assert.equal(routed, 1);
      assert.equal(writes.length, state === "active" ? 0 : 1);
      if (writes.length) {
        assert.equal(writes[0].endpoint_state, "active");
        assert.equal(writes[0].max_workers, 1);
        assert.equal(writes[0].cold_workers, 0);
        assert.equal(writes[0].inactivity_timeout, 5400);
      }
    }
    // An old three-worker pool must shrink for one clip, even when already active.
    endpoint = { endpoint_state: "active", max_workers: 3, cold_workers: 1 };
    writes = []; routed = 0;
    await routeVastWorker("standard", 0, 1);
    assert.equal(writes[0].max_workers, 1);
    assert.equal(writes[0].cold_workers, 0);
    // Real concurrent work scales up only to the configured ceiling.
    writes = []; routed = 0;
    await routeVastWorker("standard", 0, 2);
    assert.equal(writes[0].max_workers, 2);
    writes = []; routed = 0;
    await routeVastWorker("standard", 0, 8);
    assert.equal(writes[0].max_workers, 3);
    // Borrowing running Enhanced capacity must not wake or resize its pool.
    endpoint = { endpoint_state: "active", max_workers: 2, cold_workers: 0, inactivity_timeout: 7200 };
    writes = []; routed = 0;
    await routeVastWorker("standard", 0, 0);
    assert.equal(writes.length, 0);
    endpoint = { endpoint_state: "active", max_workers: 0 };
    writes = []; routed = 0;
    await routeVastWorker("standard", 0);
    assert.equal(writes[0].endpoint_state, undefined);
    assert.equal(writes[0].max_workers, 1);
    // A healthy, correctly sized pool must still protect its queued startup window.
    endpoint = { endpoint_state: "active", max_workers: 1, cold_workers: 0, inactivity_timeout: 900 };
    writes = []; routed = 0;
    await routeVastWorker("standard", 0);
    assert.equal(writes[0].inactivity_timeout, 5400);
    writes = [];
    await restoreVastIdleTimeout("standard");
    assert.deepEqual(writes[0], { inactivity_timeout: 2100 });
    endpoint = { endpoint_state: "stopped", max_workers: 1, cold_workers: 0, inactivity_timeout: 7200 };
    writes = []; routed = 0; rejected = true;
    await assert.rejects(routeVastWorker("standard", 0), /could not update endpoint capacity/);
    assert.equal(routed, 0);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of ["VAST_REQUIRE_MODEL_VOLUME", "VASTAI_API_KEY", "CLIPWEAVE_WORKER_AUTH", "VAST_INT8_ENDPOINT_ID", "VAST_INT8_ENDPOINT_NAME", "VAST_INT8_MAX_WORKERS"]) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
  }
});
