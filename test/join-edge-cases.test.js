const assert = require("node:assert/strict");
const { test } = require("node:test");
const { including, combining } = require("..");
const { HttpClient } = require("../dist/lib/http-client");

const model = (name, options = {}) => ({
  model: name,
  method: "GET",
  url: `https://example.test/${name}`,
  ...options,
});

test("projected includes replace the entire destination only on matched paths", async (t) => {
  const old = { id: 77, note: "old", nested: { private: true } };
  const rows = [
    { owner: { id: 1, profile: old, profileExtra: "keep" } },
    { owner: { profile: old } },
  ];
  const fresh = { id: 1, name: "new", note: "hidden" };
  t.mock.method(HttpClient.prototype, "request", async (url) => url.endsWith("/batch") ? [fresh] : fresh);
  for (const options of [
    { url: "https://example.test/batch", on: "owner.id", local: "id", foreign: "id" },
    { on: "owner.id", each: true, foreign: "id" },
    { params: ["owner.id"] },
  ]) {
    const result = await combining(rows, {
      includes: [model("profile", { ...options, selects: ["name"] })],
    });
    assert.deepEqual(result, [
      { owner: { id: 1, profile: { name: "new" }, profileExtra: "keep" } },
      { owner: { profile: old } },
    ]);
    assert.equal(rows[0].owner.profile.note, "old");
  }
});

test("batch join sends falsy IDs and skips rows without the matching field", async (t) => {
  const zero = { id: "0", name: "zero" };
  const disabled = { id: false };
  const blank = { id: "" };
  const parents = [
    { id: 0 }, { id: false }, { id: "" }, { id: null }, { id: "missing" },
  ];
  const request = t.mock.method(HttpClient.prototype, "request", async (url) => (
    url.endsWith("/root") ? parents : [null, { name: "no ID" }, { id: null }, zero, disabled, blank]
  ));
  const result = await including({ list: [
    model("root", { includes: [model("match", { on: "id", foreign: "id", local: "id" })] }),
  ] });

  assert.deepEqual(request.mock.calls[1].arguments[1].query, { id: [0, false, "", "missing"] });
  assert.deepEqual(result.root.map(({ match }) => match), [zero, disabled, blank, null, null]);
});

test("list join matches falsy entries and keeps the child response order", async (t) => {
  const children = [{ id: "" }, { id: "0" }, { id: false }];
  t.mock.method(HttpClient.prototype, "request", async (url) => (
    url.endsWith("/root") ? [{ ids: [0, null, false, ""] }, { ids: [null] }] : children
  ));
  const result = await including({ list: [
    model("root", { includes: [model("match", { on: "ids", local: "id" })] }),
  ] });
  assert.deepEqual(result.root.map(({ match }) => match), [children, []]);
});

test("at preserves falsy values and handles missing paths in root and child responses", async (t) => {
  const values = { zero: 0, disabled: false, blank: "", nil: null };
  t.mock.method(HttpClient.prototype, "request", async () => ({ id: 1, ...values, nested: values }));
  const result = await including({ list: [
    model("zero", { at: "zero" }),
    model("disabled", { at: "nested.disabled", selects: ["irrelevant"] }),
    model("blank", { at: "nested.blank" }),
    model("missing", { at: "nested.nil.leaf" }),
    model("root", { includes: [
      model("zero", { on: "id", at: "zero" }),
      model("disabled", { on: "id", at: "nested.disabled", each: true }),
      model("blank", { on: "id", at: "nested.blank", each: true }),
      model("missing", { on: "id", at: "nil.leaf", each: true }),
    ] }),
  ] });
  assert.deepEqual(result, {
    zero: 0, disabled: false, blank: "", missing: null,
    root: { id: 1, ...values, nested: values, missing: null },
  });
});

test("params substitutes a zero ID in the child URL", async (t) => {
  const request = t.mock.method(HttpClient.prototype, "request", async (url) => (
    url.endsWith("/root") ? { id: 0 } : { found: true }
  ));
  const result = await including({ list: [
    model("root", { includes: [
      model("match", { url: "https://example.test/match/$1", params: ["id"] }),
    ] }),
  ] });
  assert.equal(request.mock.calls[1].arguments[0], "https://example.test/match/0");
  assert.deepEqual(result.root, { id: 0, match: { found: true } });
});

test("per-item branch keeps every result and error in input order", { timeout: 1500 }, async (t) => {
  const parents = [{ id: 0 }, { id: 1 }, { id: 2 }];
  const error = new Error("second request failed");
  let finishFirst;
  const request = t.mock.method(HttpClient.prototype, "request", async (url, options) => {
    if (url.endsWith("/root")) return parents;
    if (options.query.id === 0) {
      return new Promise((resolve) => { finishFirst = resolve; });
    }
    if (options.query.id === 1) throw error;
    finishFirst({ id: 0 });
    return [{ id: 2 }];
  });
  const result = await including({ list: [
    model("root", { branches: [model("items", { each: true, on: "data.id", foreign: "id" })] }),
  ] });
  assert.equal(request.mock.callCount(), 4);
  assert.deepEqual(result.root, { data: parents, items: [{ id: 0 }, { error }, [{ id: 2 }]] });
});

test("batch branch applies excludes after processing its nested includes", async (t) => {
  t.mock.method(HttpClient.prototype, "request", async (_url, _options, name) => {
    if (name === "root") return { id: 1 };
    if (name === "related") return [{ id: 1, internal: "synthetic field" }];
    return { label: "public" };
  });
  const result = await including({ list: [
    model("root", { branches: [
      model("related", {
        on: "id",
        excludes: ["internal", "id"],
        includes: [model("detail", { params: ["id"], url: "https://example.test/detail/$1" })],
      }),
    ] }),
  ] });
  assert.deepEqual(result.root, { id: 1, related: [{ detail: { label: "public" } }] });
});

test("per-row branch applies selects to every successful response", async (t) => {
  t.mock.method(HttpClient.prototype, "request", async (url) => {
    if (url.endsWith("/root")) return [{ id: 1 }, { id: 2 }];
    return { label: url.endsWith("/1") ? "first" : "second", internal: "synthetic field" };
  });
  const result = await including({ list: [
    model("root", { branches: [
      model("related", {
        params: ["data.id"],
        url: "https://example.test/related/$1",
        selects: ["label"],
      }),
    ] }),
  ] });
  assert.deepEqual(result.root, {
    data: [{ id: 1 }, { id: 2 }],
    related: [{ label: "first" }, { label: "second" }],
  });
});

test("params branch returns an array for one or zero identities while batch keeps its shape", async (t) => {
  const request = t.mock.method(HttpClient.prototype, "request", async (url) => {
    if (url.endsWith("/root")) return { id: 0 };
    return { found: true };
  });
  const result = await including({ list: [
    model("root", { branches: [
      model("one", { url: "https://example.test/one/$1", params: ["id"] }),
      model("empty", { params: ["missing"] }),
      model("batch", { on: "id" }),
    ] }),
  ] });
  assert.equal(request.mock.callCount(), 3);
  assert.deepEqual(result.root, { id: 0, one: [{ found: true }], empty: [], batch: { found: true } });
});

test("each and batch write a nested-path result next to the `on` field at any depth", async (t) => {
  const rows = [{ code: 1, name: "one" }];
  t.mock.method(HttpClient.prototype, "request", async () => rows);
  const cases = {
    "code": [[{ code: 1 }], (d) => d[0].m],
    "list.code": [{ list: [{ code: 1 }] }, (d) => d.list[0].m],
    "user.code": [{ user: { code: 1 } }, (d) => d.user.m],
    "list.user.code": [{ list: [{ user: { code: 1 } }] }, (d) => d.list[0].user.m],
    "list.user.profile.code": [{ list: [{ user: { profile: { code: 1 } } }] }, (d) => d.list[0].user.profile.m],
  };
  for (const [on, [data, spot]] of Object.entries(cases)) {
    const batch = await combining(structuredClone(data), { includes: [model("m", { on, foreign: "code", local: "code" })] });
    const each = await combining(structuredClone(data), { includes: [model("m", { on, foreign: "code", each: true })] });
    assert.deepEqual(spot(batch), rows[0], `batch on ${on}`);
    assert.deepEqual(spot(each), rows, `each on ${on}`);
    const strip = (value) => JSON.parse(JSON.stringify(value, (key, v) => (key === "m" ? undefined : v)));
    assert.deepEqual(strip(each), data, `each on ${on} writes nowhere else`);
  }
});

test("params with on or each is a config error, as params already sends one request per row", async (t) => {
  const request = t.mock.method(HttpClient.prototype, "request", async () => ({}));
  const url = "https://example.test/u/$1";
  for (const extra of [{ on: "user.id" }, { each: true }, { many: true }]) {
    await assert.rejects(
      combining([{ user: { id: 1 } }], { includes: [model("m", { url, params: ["user.id"], ...extra })] }),
      { name: "IncludingConfigError" }
    );
  }
  assert.equal(request.mock.callCount(), 0);
});
test("params on an object parent writes the result without a `_` key, also for default", async (t) => {
  t.mock.method(HttpClient.prototype, "request", async (url) => {
    if (url.endsWith("/2")) throw new Error("down");
    return { url };
  });
  const ok = await combining({ id: 1 }, { includes: [model("m", { url: "https://example.test/u/$1", params: ["id"] })] });
  const failed = await combining({ id: 2 }, { includes: [model("m", { url: "https://example.test/u/$1", params: ["id"], default: "none" })] });
  assert.deepEqual(ok, { id: 1, m: { url: "https://example.test/u/1" } });
  assert.deepEqual(failed, { id: 2, m: "none" });
});
test("each and params send no request for an empty value and fall back per row", async (t) => {
  const response = [{ id: 1 }, { id: 2 }];
  const request = t.mock.method(HttpClient.prototype, "request", async () => response);
  const rows = [{ k: [] }, { k: [""] }, { k: "" }, { k: null }, { k: 0 }, { k: 1 }, {}];
  const each = await combining(structuredClone(rows), { includes: [model("m", { on: "k", foreign: "id", each: true })] });
  assert.deepEqual(request.mock.calls.map((call) => call.arguments[1].query), [{ id: 0 }, { id: 1 }]);
  assert.deepEqual(each.map(({ m }) => m), [[], [], null, null, response, response, undefined]);

  request.mock.resetCalls();
  const params = await combining(structuredClone(rows), { includes: [model("m", { url: "https://example.test/u/$1", params: ["k"] })] });
  assert.deepEqual(request.mock.calls.map((call) => call.arguments[0]), ["https://example.test/u/0", "https://example.test/u/1"]);
  assert.deepEqual(params.map(({ m }) => m), [null, null, null, null, response, response, undefined]);
});

test("a skipped per-row request uses `default`, also for every value of a params pair", async (t) => {
  const request = t.mock.method(HttpClient.prototype, "request", async (url) => ({ url }));
  const result = await combining([{ a: "002", b: "" }, { a: "002", b: "001" }], {
    includes: [model("m", { url: "https://example.test/x/$1/$2", params: ["a", "b"], default: "none" })],
  });
  assert.equal(request.mock.callCount(), 1);
  assert.deepEqual(result.map(({ m }) => m), ["none", { url: "https://example.test/x/002/001" }]);
});

test("a batch join with no values sends no request", async (t) => {
  const request = t.mock.method(HttpClient.prototype, "request", async () => [{ id: 1 }]);
  const result = await combining([{ k: [] }, { k: null }, {}], {
    includes: [model("m", { on: "k", foreign: "id", local: "id" })],
  });
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(result, [{ k: [], m: [] }, { k: null, m: null }, {}]);
});

test("params can read fields at different levels of the same row", async (t) => {
  const request = t.mock.method(HttpClient.prototype, "request", async (url) => ({ url }));
  const rows = [{ id: 7, meta: { code: "A" } }, { id: 8 }, { meta: { code: "C" } },
    { id: 9, meta: { code: "D" } }];
  const result = await combining(rows, {
    includes: [model("match", {
      url: "https://example.test/lookup/$1/$2",
      params: ["id", "meta.code"],
    })],
  });
  assert.deepEqual(request.mock.calls.map(({ arguments: [url] }) => url), [
    "https://example.test/lookup/7/A",
    "https://example.test/lookup/9/D",
  ]);
  assert.deepEqual(result.map(({ match }) => match), [
    { url: "https://example.test/lookup/7/A" },
    undefined,
    undefined,
    { url: "https://example.test/lookup/9/D" },
  ]);
});

test("params keep each nested array item separate when fields are at different levels", async (t) => {
  const request = t.mock.method(HttpClient.prototype, "request", async (url) => ({ url }));
  const rows = [
    { products: [{ id: 1, meta: { code: "A" } }, { id: 2, meta: { code: "B" } }] },
    { products: [{ id: 3, meta: { code: "C" } }] },
  ];
  const result = await combining(rows, {
    includes: [model("match", {
      url: "https://example.test/lookup/$1/$2",
      params: ["products.meta.code", "products.id"],
    })],
  });
  const urls = ["https://example.test/lookup/A/1", "https://example.test/lookup/B/2", "https://example.test/lookup/C/3"];
  assert.deepEqual(request.mock.calls.map(({ arguments: [url] }) => url), urls);
  assert.deepEqual(result.flatMap(({ products }) => products.map(({ match }) => match.url)), urls);
});

test("a static branch sends its configured query but a join without IDs stays skipped", async (t) => {
  const request = t.mock.method(HttpClient.prototype, "request", async (url) => (
    url.endsWith("/root") ? { id: null } : { data: { label: "lookup result" } }
  ));
  const result = await including({ list: [
    model("root", { branches: [
      model("lookup", { query: { active: true }, at: "data" }),
      model("join", { on: "id", foreign: "id" }),
    ] }),
  ] });
  assert.equal(request.mock.callCount(), 2);
  const [url, options] = request.mock.calls[1].arguments;
  assert.equal(url, "https://example.test/lookup");
  assert.deepEqual(options.query, { identities: [], active: true });
  assert.deepEqual(result.root, { id: null, lookup: { label: "lookup result" }, join: null });
});

test("branches skip empty values too: one entry per row, and null for a batch with no values", async (t) => {
  const request = t.mock.method(HttpClient.prototype, "request", async (url) => (
    url.endsWith("/root") ? [{ k: "" }, { k: 2 }] : { url }
  ));
  const result = await including({ list: [
    model("root", { branches: [
      model("perRow", { url: "https://example.test/u/$1", params: ["data.k"] }),
      model("none", { on: "missing", foreign: "id" }),
    ] }),
  ] });
  assert.equal(request.mock.callCount(), 2);
  assert.deepEqual(result.root.perRow, [null, { url: "https://example.test/u/2" }]);
  assert.equal(result.root.none, null);
});
