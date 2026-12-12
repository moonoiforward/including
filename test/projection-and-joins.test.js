const assert = require("node:assert/strict");
const { test } = require("node:test");
const { including, combining, IncludingConfigError } = require("..");
const { HttpClient } = require("../dist/lib/http-client");

const model = (name, options = {}) => ({
  url: "https://example.test/" + name, method: "GET", model: name, ...options,
});
const join = (options = {}) => model("user", { on: "uid", local: "id", foreign: "id", ...options });

test("missing batch matches remain null with either projection", async (t) => {
  t.mock.method(HttpClient.prototype, "request", async () => [{ id: 1, name: "A" }]);
  for (const projection of [{ selects: ["name"] }, { excludes: ["id"] }]) {
    const result = await combining([{ uid: 1 }, { uid: 2 }, { uid: null }], { includes: [join(projection)] });
    assert.deepEqual(result.map(row => row.user), [{ name: "A" }, null, null]);
  }
});

test("projections keep array positions including nested rows, nulls and empty objects", async (t) => {
  const rows = [{ people: [{ name: "A" }, { other: 1 }, null, { name: "C" }] }, {}, null, { people: [] }];
  t.mock.method(HttpClient.prototype, "request", async () => rows);
  for (const options of [{ selects: ["people.name"] }, { excludes: ["people.other"] }]) {
    const result = await including({ list: [model("rows", options)] });
    assert.deepEqual(result.rows, [{ people: [{ name: "A" }, {}, null, { name: "C" }] }, {}, null, { people: [] }]);
  }
});

test("nested join paths never match a hyphenated sibling", async (t) => {
  const request = t.mock.method(HttpClient.prototype, "request", async () => [{ id: 1 }]);
  const data = { "owner-id": 2, owner: { id: 1 } };
  const result = await combining(data, { includes: [join({ on: "owner.id" })] });
  assert.deepEqual(request.mock.calls[0].arguments[1].query, { id: [1] });
  assert.deepEqual(result, { "owner-id": 2, owner: { id: 1, user: { id: 1 } } });
});

test("duplicate output names fail before any requests and unrelated parents can reuse names", async (t) => {
  const request = t.mock.method(HttpClient.prototype, "request", async () => ({ uid: 1 }));
  await assert.rejects(including({ list: [model("x"), model("x")] }), IncludingConfigError);
  await assert.rejects(including({ list: [model("x", { includes: [join()], branches: [join()] })] }), IncludingConfigError);
  await assert.rejects(combining({}, { includes: [join(), join()] }), IncludingConfigError);
  assert.equal(request.mock.callCount(), 0);
  await including({ list: ["a", "b"].map(name => model(name, { includes: [join({ each: true })] })) });
  assert.equal(request.mock.callCount(), 4);
});

test("falsy defaults survive failed and skipped lookups", async (t) => {
  t.mock.method(HttpClient.prototype, "request", async () => { throw new Error("down"); });
  for (const value of [false, 0, ""]) {
    const rows = await combining([{ uid: 1 }, { uid: null }], { includes: [join({ each: true, default: value })] });
    assert.deepEqual(rows.map(row => row.user), [value, value]);
  }
});
