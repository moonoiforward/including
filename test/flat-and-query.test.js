const assert = require("node:assert/strict");
const { test } = require("node:test");
const { flatten, unflatten } = require("../dist/lib/flat");
const { toQueryString } = require("../dist/lib/query-string");

test("flatten writes nested objects and arrays as dot paths", () => {
  assert.deepEqual(flatten({ a: { b: [1, { c: 2 }] }, d: "x" }), {
    "a.b.0": 1,
    "a.b.1.c": 2,
    d: "x",
  });
  assert.deepEqual(flatten([{ id: 1 }, { id: 2 }]), { "0.id": 1, "1.id": 2 });
});

test("flatten keeps empty containers, null, Dates and Buffers as values", () => {
  const date = new Date(0);
  const buffer = Buffer.from("ab");
  assert.deepEqual(flatten({ a: {}, b: [], c: null, d: date, e: buffer }), {
    a: {},
    b: [],
    c: null,
    d: date,
    e: buffer,
  });
});

test("unflatten rebuilds arrays from numeric segments", () => {
  assert.deepEqual(unflatten({ "0.id": 1, "1.id": 2 }), { 0: { id: 1 }, 1: { id: 2 } });
  assert.deepEqual(unflatten({ "a.0": "x", "a.1": "y", "b.c": true }), {
    a: ["x", "y"],
    b: { c: true },
  });
});

test("unflatten merges dotted keys with nested values", () => {
  assert.deepEqual(unflatten({ "a.b": 1, a: { c: 2 } }), { a: { b: 1, c: 2 } });
});

test("unflatten keeps an existing scalar instead of overwriting it", () => {
  assert.deepEqual(unflatten({ a: 1, "a.b": 2 }), { a: 1 });
});

test("unflatten ignores __proto__ paths", () => {
  const result = unflatten({ "__proto__.polluted": true, "a.__proto__.x": 1, ok: 1 });
  assert.deepEqual(result, { ok: 1 });
  assert.equal({}.polluted, undefined);
});

test("unflatten keeps fields named like Object.prototype members", () => {
  assert.deepEqual(unflatten({ "constructor.name": "x", "toString.a": 1 }), {
    constructor: { name: "x" },
    toString: { a: 1 },
  });
});

test("unflatten returns non-object input unchanged", () => {
  const list = [1, 2];
  assert.equal(unflatten(list), list);
  assert.equal(unflatten("text"), "text");
  assert.equal(unflatten(null), null);
});

test("flatten and unflatten round-trip API data", () => {
  const data = {
    user: { id: 1, address: { geo: { lat: "-37.3159" } } },
    posts: [{ id: 1, tags: ["a", "b"] }],
  };
  assert.deepEqual(unflatten(flatten(data)), data);
});

test("toQueryString builds bracket queries", () => {
  assert.equal(toQueryString({ id: [1, 2, 3] }), "id[]=1&id[]=2&id[]=3");
  assert.equal(toQueryString({ _limit: 2, userId: 1 }), "_limit=2&userId=1");
  assert.equal(
    toQueryString({ filter: { brands: ["Audi"], ok: true }, page: { index: 0 } }),
    "filter[brands][]=Audi&filter[ok]=true&page[index]=0"
  );
  assert.equal(toQueryString({ list: [{ id: 1 }, { id: 2 }] }), "list[0][id]=1&list[1][id]=2");
});

test("toQueryString encodes values and skips missing ones", () => {
  assert.equal(toQueryString({ q: "a b&c", th: "ไทย" }), "q=a%20b%26c&th=%E0%B9%84%E0%B8%97%E0%B8%A2");
  assert.equal(toQueryString({ a: null, b: undefined, c: [], d: {}, e: () => 1, f: 0, g: false, h: "" }), "f=0&g=false&h=");
  assert.equal(toQueryString({}), "");
});
