import assert from "node:assert/strict";
import test from "node:test";
import { orderRenderQueue, RENDER_QUEUE_FAIRNESS_MS } from "../src/lib/render-queue-order.ts";

const now = Date.parse("2026-11-05T18:00:00Z");
const at = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
const job = (id, ownerId, projectId, minutesAgo, clipPosition) => ({ id, ownerId, projectId, createdAt: at(minutesAgo), clipPosition });

test("today's interleaving: the active project's next clip goes before an older project", () => {
  // Replays 2026-11-05: while "We can't" clip 1 rendered, "Be proud" clip 2 and
  // "We can't" clip 2 were both queued. The worker should stay on "We can't".
  const queued = [job("proud-2", "u1", "proud", 15, 1), job("cant-2", "u1", "cant", 1, 1)];
  assert.deepEqual(orderRenderQueue(queued, { ownerId: "u1", projectId: "cant" }, now), ["cant-2", "proud-2"]);
});

test("a project's clips run in clip order, not submission order", () => {
  const queued = [job("c3", "u1", "p", 10, 2), job("c1", "u1", "p", 5, 0), job("c2", "u1", "p", 8, 1)];
  assert.deepEqual(orderRenderQueue(queued, null, now), ["c1", "c2", "c3"]);
});

test("after the active project, the same user's other projects come before other users", () => {
  const queued = [job("other", "u2", "x", 30), job("mine-b", "u1", "b", 5), job("mine-a", "u1", "a", 10)];
  assert.deepEqual(orderRenderQueue(queued, { ownerId: "u1", projectId: "done" }, now), ["mine-a", "mine-b", "other"]);
});

test("without an active project, projects run oldest first and stay grouped", () => {
  const queued = [job("b1", "u2", "b", 20, 0), job("a2", "u1", "a", 5, 1), job("a1", "u1", "a", 30, 0), job("b2", "u2", "b", 1, 1)];
  assert.deepEqual(orderRenderQueue(queued, null, now), ["a1", "a2", "b1", "b2"]);
});

test("another user's project waiting past the fairness limit jumps ahead", () => {
  const waited = RENDER_QUEUE_FAIRNESS_MS / 60_000 + 1;
  const queued = [job("mine", "u1", "p", 2, 5), job("theirs", "u2", "q", waited, 0)];
  assert.deepEqual(orderRenderQueue(queued, { ownerId: "u1", projectId: "p" }, now), ["theirs", "mine"]);
  // The same user's own long wait does not reorder their projects.
  const own = [job("next", "u1", "p", 2, 5), job("older", "u1", "q", waited, 0)];
  assert.deepEqual(orderRenderQueue(own, { ownerId: "u1", projectId: "p" }, now), ["next", "older"]);
});

test("an empty queue is an empty order", () => {
  assert.deepEqual(orderRenderQueue([], null, now), []);
});
