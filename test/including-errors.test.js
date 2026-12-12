const assert = require("node:assert/strict");
const { test } = require("node:test");
const { setImmediate } = require("node:timers/promises");
const { including, IncludingConfigError } = require("..");
const { HttpClient } = require("../dist/lib/http-client");
const { Session } = require("../dist/models/Session");

const model = (name) => ({ model: name, method: "GET", url: `https://example.test/${name}` });

test("invalid top-level setup rejects before any request, without calling onDone", async (t) => {
  const before = Object.keys(Session.data);
  const request = t.mock.method(HttpClient.prototype, "request", async () => ({ id: 1 }));
  const onDone = t.mock.fn();
  const error = await including({
    list: [{ ...model("invalid"), url: undefined, onDone }, model("sibling")],
  }).catch((e) => e);
  assert.ok(error instanceof IncludingConfigError);
  assert.ok(error instanceof TypeError);
  assert.deepEqual(error.issues, [{ path: "list[0]", model: "invalid", message: "`url` must be a non-empty string" }]);
  assert.equal(request.mock.callCount(), 0);
  assert.equal(onDone.mock.callCount(), 0);
  assert.deepEqual(Object.keys(Session.data), before);
});

test("malformed child setup rejects the whole call before any request", async (t) => {
  const before = Object.keys(Session.data);
  const request = t.mock.method(HttpClient.prototype, "request", async () => ({ id: 1 }));
  const error = await including({ list: [{
    ...model("root"),
    includes: [
      { ...model("bad"), method: undefined, on: "id" },
      { ...model("slow"), on: "id", local: "id" },
    ],
  }] }).catch((e) => e);
  assert.ok(error instanceof IncludingConfigError);
  assert.match(error.message, /list\[0\]\.includes\[0\] \("bad"\): `method` must be a non-empty string/);
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(Object.keys(Session.data), before);
});

test("keeps the top-level HTTP error shape and successful sibling data", { timeout: 1500 }, async (t) => {
  const failure = Error("network failure");
  t.mock.method(HttpClient.prototype, "request", async (url) => {
    if (url.endsWith("/bad")) throw failure;
    return { id: 1, isError: true };
  });
  const failed = t.mock.fn();
  const completed = t.mock.fn();
  const result = await including({ list: [
    { ...model("bad"), onDone: failed },
    { ...model("good"), onDone: completed },
  ] });
  assert.deepEqual(result.bad, { isError: true, error: failure });
  assert.deepEqual(result.good, { id: 1, isError: true });
  assert.deepEqual(failed.mock.calls[0].arguments, [failure, null]);
  assert.deepEqual(completed.mock.calls[0].arguments, [null, result.good]);
});

test("child HTTP failures retain include fallback and branch error", { timeout: 1500 }, async (t) => {
  const failure = Error("upstream failure");
  t.mock.method(HttpClient.prototype, "request", async (url) => {
    if (url.endsWith("/root")) return { id: 1 };
    throw failure;
  });
  const { root } = await including({ list: [{
    ...model("root"),
    includes: [{ ...model("child"), url: "https://example.test/child/$1", params: ["id"], default: "fallback" }],
    branches: [{ ...model("branch"), on: "id" }],
  }] });
  assert.deepEqual(root, { id: 1, child: "fallback", branch: { error: failure } });
});

test("nested processing errors reach onDone", { timeout: 1500 }, async (t) => {
  const failure = Error("nested builder failed");
  t.mock.method(HttpClient.prototype, "request", async () => ({ id: 1 }));
  const onDone = t.mock.fn();
  const { root } = await including({ list: [{
    ...model("root"),
    onDone,
    includes: [{
      ...model("child"), on: "id", each: true,
      includes: [{ ...model("nested"), buildQuery() { throw failure; } }],
    }],
  }] });
  assert.deepEqual(root, { error: failure });
  assert.deepEqual(onDone.mock.calls[0].arguments, [failure, null]);
});

test("sync and async callbacks cannot fail the call or leak its session", { timeout: 1500 }, async (t) => {
  const before = Object.keys(Session.data);
  t.mock.method(HttpClient.prototype, "request", async () => null);
  const onDone = t.mock.fn(async () => { throw Error("async observer failed"); });
  const result = await including({ list: [{
    ...model("root"),
    onSuccess() { throw Error("observer failed"); },
    onDone,
  }] });
  await setImmediate();
  assert.deepEqual(result, { root: null });
  assert.deepEqual(onDone.mock.calls[0].arguments, [null, null]);
  assert.deepEqual(Object.keys(Session.data), before);
});
