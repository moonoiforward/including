const assert = require("node:assert/strict");
const { test } = require("node:test");
const { including } = require("..");
const { HttpClient } = require("../dist/lib/http-client");

const rootUrl = "https://example.test/root";

function includeWithSession(query, body) {
  return { list: [{
    url: rootUrl,
    method: "GET",
    model: "root",
    sessions: { id: "rootId" },
    includes: [{
      url: "https://example.test/child",
      method: "POST",
      model: "child",
      on: "id",
      foreign: "parentId",
      each: true,
      query,
      body,
    }],
  }] };
}

function mockRequests(t, ids) {
  const sent = [];
  const remaining = [...ids];
  t.mock.method(HttpClient.prototype, "request", async function (url, options) {
    if (url === rootUrl) return { id: remaining.shift() };
    sent.push({ sessionId: this.sessionId, query: options.query, body: options.body });
    return { found: true };
  });
  return sent;
}

test("reusing a config sequentially resolves the current session in query and body", async (t) => {
  const query = { owner: "$rootId", limit: 2 };
  const body = { owner: "$rootId", enabled: false };
  const config = includeWithSession(query, body);
  const sent = mockRequests(t, [10, 20]);

  assert.deepEqual(await including(config), { root: { id: 10, child: { found: true } } });
  assert.deepEqual(await including(config), { root: { id: 20, child: { found: true } } });
  assert.deepEqual(sent.map(({ query, body }) => ({ query, body })), [
    { query: { owner: 10, limit: 2 }, body: { owner: 10, enabled: false, parentId: 10 } },
    { query: { owner: 20, limit: 2 }, body: { owner: 20, enabled: false, parentId: 20 } },
  ]);
  assert.deepEqual(query, { owner: "$rootId", limit: 2 });
  assert.deepEqual(body, { owner: "$rootId", enabled: false });
});

test("concurrent calls with the same frozen config use separate session values", async (t) => {
  const query = Object.freeze({ owner: "$rootId" });
  const body = Object.freeze({ owner: "$rootId" });
  const config = includeWithSession(query, body);
  const sent = mockRequests(t, [30, 40]);

  const results = await Promise.all([including(config), including(config)]);
  assert.deepEqual(results, [
    { root: { id: 30, child: { found: true } } },
    { root: { id: 40, child: { found: true } } },
  ]);
  assert.equal(sent.length, 2);
  assert.notEqual(sent[0].sessionId, sent[1].sessionId);
  const byParent = new Map(sent.map(({ query, body }) => [body.parentId, query.owner]));
  assert.deepEqual(byParent, new Map([[30, 30], [40, 40]]));
  for (const { body } of sent) {
    assert.equal(body.owner, body.parentId);
  }
});
