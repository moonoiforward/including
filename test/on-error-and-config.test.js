const assert = require("node:assert/strict");
const { describe, test } = require("node:test");
const { including, combining, IncludingConfigError } = require("..");
const { HttpClient } = require("../dist/lib/http-client");

const model = (name, options = {}) => ({
  model: name,
  method: "GET",
  url: `https://example.test/${name}`,
  ...options,
});
const failOn = (t, pattern) =>
  t.mock.method(HttpClient.prototype, "request", async (url) => {
    if (pattern.test(url)) throw new Error(`down: ${url}`);
    return url.endsWith("/root") ? [{ id: 1 }, { id: 2 }] : [{ id: 1 }, { id: 2 }];
  });

describe("onError", () => {
  test("an include's onError gets the error and the request, and the result keeps default", async (t) => {
    failOn(t, /\/author/);
    const calls = [];
    const result = await including({ list: [
      model("root", { includes: [model("author", { on: "id", foreign: "id", local: "id", default: "none", onError: (...args) => calls.push(args) })] }),
    ] });
    assert.deepEqual(result.root.map(({ author }) => author), ["none", "none"]);
    assert.equal(calls.length, 1);
    const [error, request] = calls[0];
    assert.match(error.message, /down: https:\/\/example.test\/author/);
    assert.equal(request.model, "author");
    assert.equal(request.url, "https://example.test/author");
    assert.equal(request.method, "GET");
    assert.deepEqual(request.query, { id: [1, 2] });
  });

  test("per-row includes report once per failed row", async (t) => {
    failOn(t, /\/u\/2$/);
    const onError = t.mock.fn();
    const result = await including({ list: [
      model("root", { includes: [model("user", { url: "https://example.test/u/$1", params: ["id"], onError })] }),
    ] });
    assert.equal(onError.mock.callCount(), 1);
    assert.equal(onError.mock.calls[0].arguments[1].url, "https://example.test/u/2");
    assert.equal(result.root[1].user, null);
    assert.deepEqual(result.root[0].user, [{ id: 1 }, { id: 2 }]);
  });

  test("the call's onError sees every failure, top-level and nested, after the entry's own", async (t) => {
    failOn(t, /\/(broken|child|branch)/);
    const order = [];
    const result = await including({
      onError: (error, request) => order.push(`call:${request.model}`),
      list: [
        model("broken", { onError: () => order.push("entry:broken") }),
        model("root", {
          // With branches, the root's array is wrapped as { data }.
          includes: [model("child", { on: "data.id", onError: () => order.push("entry:child") })],
          branches: [model("branch", { on: "data.id" })],
        }),
      ],
    });
    assert.equal(result.broken.isError, true);
    assert.deepEqual([...order].sort(), ["call:branch", "call:broken", "call:child", "entry:broken", "entry:child"]);
    assert.ok(order.indexOf("entry:child") < order.indexOf("call:child"));
  });

  test("combining accepts onError too", async (t) => {
    failOn(t, /\/m/);
    const onError = t.mock.fn();
    await combining([{ id: 1 }], { onError, includes: [model("m", { on: "id" })] });
    assert.equal(onError.mock.callCount(), 1);
    assert.equal(onError.mock.calls[0].arguments[1].model, "m");
  });

  test("is not called for a success or for a request skipped on an empty value", async (t) => {
    const request = failOn(t, /never/);
    const onError = t.mock.fn();
    await combining([{ id: "" }, { id: 1 }], { onError, includes: [model("m", { url: "https://example.test/m/$1", params: ["id"] })] });
    assert.equal(request.mock.callCount(), 1);
    assert.equal(onError.mock.callCount(), 0);
  });

  test("a throwing or rejecting onError does not change the result", async (t) => {
    failOn(t, /\/m/);
    const result = await combining([{ id: 1 }], {
      onError: async () => { throw new Error("async boom"); },
      includes: [model("m", { on: "id", default: "none", onError: () => { throw new Error("boom"); } })],
    });
    assert.deepEqual(result, [{ id: 1, m: "none" }]);
  });
});

describe("config checks", () => {
  const issuesOf = async (promise) => {
    const error = await promise.catch((e) => e);
    assert.ok(error instanceof IncludingConfigError, `expected IncludingConfigError, got ${error}`);
    return error.issues.map(({ path, message }) => `${path}: ${message}`);
  };

  test("conflicting field projections are rejected at every depth before HTTP", async (t) => {
    const request = t.mock.method(HttpClient.prototype, "request", async () => ({}));
    const conflict = model("user", { selects: ["name"], excludes: ["private"] });
    const message = "use either `selects` or `excludes`, not both";
    assert.deepEqual(await issuesOf(including({ list: [
      conflict, model("root", { includes: [conflict], branches: [conflict] }),
    ] })), [
      "list[0]: " + message,
      "list[1].includes[0]: " + message,
      "list[1].branches[0]: " + message,
    ]);
    assert.deepEqual(await issuesOf(combining({ id: 1 }, { includes: [conflict] })), [
      "includes[0]: " + message,
    ]);
    assert.equal(request.mock.callCount(), 0);
  });

  test("every problem is listed with its path, and nothing is sent", async (t) => {
    const request = t.mock.method(HttpClient.prototype, "request", async () => ({}));
    const issues = await issuesOf(including({
      list: [
        model("a", { url: "" }),
        model("b", {
          includes: [
            { url: "https://example.test/x", method: "GET" },
            model("c", { each: true }),
            model("d", { url: "https://example.test/d/$1/$2", params: ["k"] }),
            model("e", { params: [], onSuccess: "nope", timeout: -1 }),
          ],
          branches: "nope",
        }),
      ],
    }));
    assert.deepEqual(issues, [
      "list[0]: `url` must be a non-empty string",
      "list[1].includes[0]: `model` must be a non-empty string",
      "list[1].includes[1]: `each` needs `on`, the field whose value is sent with each request",
      "list[1].includes[2]: `url` has 2 $ placeholders but `params` gives only 1 value(s)",
      "list[1].includes[3]: `params` must be a non-empty array of field paths",
      "list[1].includes[3]: `timeout` must be a positive number of milliseconds",
      "list[1].includes[3]: `onSuccess` must be a function",
      "list[1]: `branches` must be an array",
    ]);
    assert.equal(request.mock.callCount(), 0);
  });

  test("the message names the model of each bad entry", async () => {
    const error = await including({ list: [model("post", { method: undefined })] }).catch((e) => e);
    assert.match(error.message, /^Invalid including config:\n- list\[0\] \("post"\): `method` must be a non-empty string/);
  });

  test("params may have fewer $ placeholders than values, to send one request per row", async (t) => {
    const request = t.mock.method(HttpClient.prototype, "request", async () => ({ ok: true }));
    const result = await combining([{ id: 1 }, { id: 2 }], { includes: [model("m", { method: "POST", params: ["id"] })] });
    assert.equal(request.mock.callCount(), 2);
    assert.deepEqual(result, [{ id: 1, m: { ok: true } }, { id: 2, m: { ok: true } }]);
  });

  test("call options and combining are checked too", async () => {
    assert.deepEqual(await issuesOf(including({ list: [], onError: "nope", timeout: "1s" })), [
      "onError: must be a function",
      "timeout: must be a positive number of milliseconds",
    ]);
    assert.deepEqual(await issuesOf(including({})), ["list: must be an array"]);
    assert.deepEqual(await issuesOf(including()), ["options: must be an object with a `list` array"]);
    assert.deepEqual(await issuesOf(combining({}, { includes: "nope" })), ["includes: must be an array"]);
    assert.deepEqual(await issuesOf(combining({}, { includes: [model("m", { on: "" })] })), [
      "includes[0]: `on` must be a non-empty string",
    ]);
  });

  test("valid configs pass, null options count as absent", async (t) => {
    t.mock.method(HttpClient.prototype, "request", async () => [{ id: 1 }]);
    const result = await including({ list: [
      model("root", { params: null, each: null, timeout: null, onError: null, includes: [model("m", { on: "id", local: "id", many: true })] }),
    ] });
    assert.deepEqual(result.root, [{ id: 1, m: [{ id: 1 }] }]);
  });
});
