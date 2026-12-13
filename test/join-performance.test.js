const assert = require("node:assert/strict");
const { test } = require("node:test");
const { combining, including, IncludingConfigError } = require("..");
const { HttpClient } = require("../dist/lib/http-client");
const MyObject = require("../dist/lib/my-object").default;
const { applyReplacements } = require("../dist/lib/flat");

const entry = (options = {}) => ({
  model: "child", method: "GET", url: "https://example.invalid/items",
  on: "id", local: "id", foreign: "ids", ...options,
});
const combine = (input, options) => combining(input, { includes: [entry(options)] });

test("indexed joins retain the first match, equivalent keys, falsy values and missing IDs", async t => {
  const rows = [null, "skip", { id: "1", first: true }, { id: 1 }, { id: 0 }, { id: false }, { id: "" }];
  t.mock.method(HttpClient.prototype, "request", async () => rows);
  const result = await combine([1, "1", "0", false, "", 7, null].map(id => ({ id })));
  assert.deepEqual(result.map(row => row.child), [rows[2], rows[2], rows[4], rows[5], rows[6], null, null]);
  result[0].child.first = false;
  assert.equal(rows[2].first, true);
  assert.equal(result[1].child.first, true);
});

test("array joins retain response order and duplicate rows alongside scalar joins", async t => {
  const rows = [{ id: 2 }, { id: 1 }, { id: 2, extra: true }];
  t.mock.method(HttpClient.prototype, "request", async () => rows);
  const result = await combine([{ id: [1, 2] }, { id: 2 }, { id: [] }]);
  assert.deepEqual(result.map(row => row.child), [rows, rows[0], []]);
});

test("deduplication preserves first occurrence, holes, NaN filtering and reference equality", () => {
  const obj = {};
  const values = [, NaN, -0, 0, false, "0", obj, obj, {}, NaN, undefined];
  assert.deepEqual(MyObject.filterDuplicate(values), values.filter((v, i) => values.indexOf(v) === i));
});

test("unrelated fields survive every three-element combination of mixed JSON values", async t => {
  // ทดสอบครบ 9 × 9 × 9 แบบ เพื่อให้เจอกรณีที่ null หรือค่าคนละชนิดทำให้ตำแหน่งแถวเลื่อน
  const values = [null, 0, false, "x", {}, [], { x: 1 }, [1], { x: { a: 2 } }];
  const input = [];
  for (const a of values) for (const b of values) for (const c of values) {
    input.push({ id: 1, items: [a, b, c] });
  }
  const before = structuredClone(input);
  const request = t.mock.method(HttpClient.prototype, "request", async () => [{ id: 1 }]);
  const output = await combine(input, { duplicate: false });
  assert.deepEqual(request.mock.calls[0].arguments[1].query.ids, [1]);
  assert.deepEqual(output, before.map(row => ({ ...row, child: { id: 1 } })));
  assert.deepEqual(input, before);
});

test("nested writes retain nulls, numeric and dotted keys, empty containers and untouched rows", async t => {
  const input = {
    items: [{ id: 1 }, null, { id: 2 }, [], {}, { nested: [[1, null], []] }],
    "items.id": 99, labels: { "01": "one", "1": "two" },
  };
  const before = structuredClone(input);
  const request = t.mock.method(HttpClient.prototype, "request", async () => [{ id: 1, "a.b": true }]);
  const result = await combine(input, { on: "items.id" });
  assert.deepEqual(request.mock.calls[0].arguments[1].query.ids, [1, 2]);
  assert.deepEqual(input, before);
  before.items[0].child = { id: 1, "a.b": true };
  before.items[2].child = null;
  assert.deepEqual(result, before);
});

test("dotted destinations preserve sibling fields and replace stale subtrees", () => {
  const input = { meta: { label: "keep", owner: { old: true } } };
  assert.deepEqual(applyReplacements(input, { "meta.owner": { id: 1 }, "other.user": null }),
    { meta: { label: "keep", owner: { id: 1 } }, other: { user: null } });
  assert.deepEqual(input.meta.owner, { old: true });
});

for (const mode of ["each", "params"]) {
  test(mode + " results stay isolated across concurrent calls with frozen input and responses", async t => {
    const original = Object.freeze({ id: 1 });
    const input = Object.freeze([original, original]);
    const response = Object.freeze({ nested: Object.freeze({ name: "ok" }) });
    const request = t.mock.method(HttpClient.prototype, "request", async () => response);
    const options = mode === "each" ? { each: true } : { on: undefined, params: ["id"] };
    const [a, b] = await Promise.all([combine(input, options), combine(input, { ...options, model: "other" })]);
    assert.equal(request.mock.callCount(), 4);
    assert.deepEqual(a, input.map(row => ({ ...row, child: response })));
    assert.deepEqual(b, input.map(row => ({ ...row, other: response })));
    a[0].child.nested.name = "changed";
    assert.equal(a[1].child.nested.name, "ok");
    assert.equal(b[0].other.nested.name, "ok");
    assert.equal(response.nested.name, "ok");
  });
}

test("leaf responses bypass flatten even with projection", async t => {
  const flatten = t.mock.method(MyObject, "flatten");
  t.mock.method(HttpClient.prototype, "request", async () => [{ id: 1, note: "omit" }]);
  assert.deepEqual(await including({ list: [entry({ selects: ["id"] })] }), { child: [{ id: 1 }] });
  assert.equal(flatten.mock.callCount(), 0);
});

test("invalid nested options fail before HTTP and report their location", async t => {
  const request = t.mock.method(HttpClient.prototype, "request", async () => []);
  for (const options of [{ selects: "id" }, { excludes: [1] }, { selects: [" "] },
    { local: 1 }, { foreign: {} }, { on: [] }, { params: "id" }, { includes: {} }, { branches: {} }]) {
    await assert.rejects(including({ list: [entry({ includes: [entry(options)] })] }), error =>
      error instanceof IncludingConfigError && error.issues[0].path === "list[0].includes[0]");
  }
  assert.equal(request.mock.callCount(), 0);
});

test("unexpected batch object reports model and extraction path without response data", async t => {
  t.mock.method(HttpClient.prototype, "request", async () => ({ data: { secret: "private" } }));
  const matches = error => error instanceof TypeError && /child.*array.*data.*object.*at/.test(error.message)
    && !error.message.includes("private");
  await assert.rejects(combine({ id: 1 }, { at: "data" }), matches);
  const result = await including({ list: [entry({ model: "root", includes: [entry({ on: "data.secret", at: "data" })] })] });
  assert.ok(matches(result.root.error));
});

test("array branches do not conflict with array methods or length", async t => {
  t.mock.method(HttpClient.prototype, "request", async (_, options, model) =>
    model === "root" ? { rows: [{ id: 1 }, null] } : { ok: true });
  const branches = ["length", "slice"].map(model => entry({ model, on: undefined }));
  const result = await including({ list: [entry({ model: "root", at: "rows", branches })] });
  assert.deepEqual(result.root, { data: [{ id: 1 }, null], length: { ok: true }, slice: { ok: true } });
});

test("overlapping output paths follow configuration order even if requests finish out of order", async t => {
  t.mock.method(HttpClient.prototype, "request", async (_, options, model) => {
    if (model === "owner.profile") {
      await new Promise(resolve => setImmediate(resolve));
      return { source: "first" };
    }
    return { source: "last" };
  });
  const result = await combining({ id: 1, owner: { id: 2 } }, {
    includes: [entry({ model: "owner.profile", each: true }), entry({ model: "profile", on: "owner.id", each: true })],
  });
  assert.deepEqual(result.owner.profile, { source: "last" });
});
