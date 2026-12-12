const assert = require("node:assert/strict");
const { test } = require("node:test");
const { combining } = require("..");
const { HttpClient } = require("../dist/lib/http-client");
const { Session } = require("../dist/models/Session");

const child = {
  url: "https://example.test/items",
  model: "item",
  method: "GET",
  on: "id",
  each: true,
};

test("repeated successful combining calls do not accumulate sessions", async () => {
  const before = Object.keys(Session.data);
  for (let id = 0; id < 20; id++) {
    assert.deepEqual(await combining({ id }, { includes: [] }), { id });
  }
  assert.deepEqual(Object.keys(Session.data), before);
});

test("concurrent calls retain their own session until their request finishes", { timeout: 1500 }, async (t) => {
  const before = Object.keys(Session.data);
  const pending = new Map();
  t.mock.method(HttpClient.prototype, "request", function (url) {
    return new Promise((resolve) => {
      pending.set(url, { resolve, sessionId: this.sessionId });
    });
  });
  const first = combining({ id: 1 }, { includes: [child] });
  const second = combining({ id: 2 }, {
    includes: [{ ...child, url: "https://example.test/other" }],
  });
  const firstRequest = pending.get(child.url);
  const secondRequest = pending.get("https://example.test/other");
  assert.notEqual(firstRequest.sessionId, secondRequest.sessionId);
  assert.ok(Session.data[firstRequest.sessionId]);
  assert.ok(Session.data[secondRequest.sessionId]);

  firstRequest.resolve({ name: "first" });
  assert.deepEqual(await first, { id: 1, item: { name: "first" } });
  assert.equal(Session.data[firstRequest.sessionId], undefined);
  assert.ok(Session.data[secondRequest.sessionId]);

  secondRequest.resolve({ name: "second" });
  assert.deepEqual(await second, { id: 2, item: { name: "second" } });
  assert.deepEqual(Object.keys(Session.data), before);
});

test("combining clears its session and preserves the processing error", async () => {
  const before = Object.keys(Session.data);
  const error = new Error("query builder failed");
  const operation = combining({ id: 1 }, {
    includes: [{ ...child, buildQuery() { throw error; } }],
  });
  await assert.rejects(operation, (received) => received === error);
  assert.deepEqual(Object.keys(Session.data), before);
});

test("combining clears its session if constructing an include throws", async () => {
  const before = Object.keys(Session.data);
  await assert.rejects(combining({ id: 1 }, { includes: [null] }), TypeError);
  assert.deepEqual(Object.keys(Session.data), before);
});
