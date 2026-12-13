const assert = require("node:assert/strict");
const { test } = require("node:test");
const fetch = require("node-fetch");
const { including, combining, IncludingConfigError } = require("..");
const { HttpClient } = require("../dist/lib/http-client");
const { Session } = require("../dist/models/Session");

const entry = (model, extra) => ({ method: "GET", url: "https://example.test/" + model, model, ...extra });
const join = (rows, options) => combining(rows, {
  includes: [entry("user", { on: "id", foreign: "id", local: "id", ...options })],
});

test("buildDefault runs per missing scalar, before a projection could hide a real match", async t => {
  t.mock.method(HttpClient.prototype, "request", async () => [{ id: 0 }, { id: false }]);
  let calls = 0;
  const result = await join([0, false, 2, 3].map(id => ({ id })), {
    selects: ["name"], buildDefault: () => ({ missing: ++calls }), default: "error",
  });
  assert.deepEqual(result.map(x => x.user), [{}, {}, { missing: 1 }, { missing: 2 }]);
  assert.equal(calls, 2);
});

test("a partially matched ID list keeps its rows and an empty match uses buildDefault", async t => {
  t.mock.method(HttpClient.prototype, "request", async () => [{ id: 1 }]);
  const result = await join([{ id: [2, 1] }, { id: [3] }, { id: 4 }], { buildDefault: () => false });
  assert.deepEqual(result.map(x => x.user), [[{ id: 1 }], false, false]);
  assert.equal((await join({ id: 9 }, { buildDefault: () => 0 })).user, 0);
  assert.equal((await join({ id: 9 }, { default: "error" })).user, null);
});

test("empty batch values have a destination, absent paths and skipped each do not trigger builders", async t => {
  const request = t.mock.method(HttpClient.prototype, "request", async () => []);
  const buildDefault = t.mock.fn(() => "missing");
  const buildError = t.mock.fn(() => "failed");
  const result = await join([{ id: null }, { id: [] }, {}], { buildDefault, buildError });
  assert.deepEqual(result, [{ id: null, user: "missing" }, { id: [], user: "missing" }, {}]);
  assert.equal((await join({ id: null }, { each: true, buildDefault, buildError, default: 0 })).user, 0);
  assert.equal(buildDefault.mock.callCount(), 2);
  assert.equal(buildError.mock.callCount() + request.mock.callCount(), 0);
});

test("buildError overrides default once per failed batch and preserves onError", async t => {
  t.mock.method(HttpClient.prototype, "request", async () => { throw { kind: "timeout" }; });
  const buildError = t.mock.fn(() => ({ unavailable: true }));
  const buildDefault = t.mock.fn();
  const onError = t.mock.fn();
  const result = await join([{ id: 1 }, { id: 2 }], { buildError, buildDefault, onError, default: [] });
  assert.deepEqual(result.map(row => row.user), [{ unavailable: true }, { unavailable: true }]);
  assert.notEqual(result[0].user, result[1].user);
  assert.equal(buildError.mock.callCount(), 1);
  assert.equal(onError.mock.calls[0].arguments[0].kind, "timeout");
  assert.equal(buildDefault.mock.callCount(), 0);
});

test("each and params use buildError only on failed requests and preserve falsy results", async t => {
  t.mock.method(HttpClient.prototype, "request", async (url, options) => {
    if (url.endsWith("/2") || options.query.id === 2) throw { kind: "network" };
    return null;
  });
  for (const mode of [{ each: true }, { params: ["id"], on: undefined, url: "https://example.test/u/$1" }]) {
    const result = await join([{ id: 1 }, { id: 2 }], {
      ...mode, default: "old", buildDefault: () => "miss", buildError: () => "",
    });
    assert.deepEqual(result.map(x => x.user), [null, ""]);
  }
});

test("accepted codes are additive, local to each entry and treated as success", async t => {
  t.mock.method(fetch, "default", async url => {
    const path = new URL(url).pathname;
    return new fetch.Response(path === "/root" ? '{"id":1}' : '[{"id":1}]',
      { status: path === "/branch" ? 201 : 404 });
  });
  const onError = t.mock.fn(), onSuccess = t.mock.fn(), buildError = t.mock.fn(() => "down");
  const opts = { acceptStatusCodes: [404], onSuccess, buildError };
  const result = await including({ onError, list: [
    entry("root", { ...opts, includes: [entry("user", { ...opts, on: "id", local: "id" }),
      entry("denied", { on: "id", buildError })], branches: [entry("branch", opts)] }),
    entry("other", {}),
  ] });
  assert.deepEqual(result.root, { id: 1, user: { id: 1 }, branch: [{ id: 1 }], denied: "down" });
  assert.equal(result.other.isError, true);
  assert.equal(onSuccess.mock.callCount(), 3);
  assert.equal(onError.mock.callCount(), 2);
  assert.equal(buildError.mock.callCount(), 1);
});

test("accepted empty responses use batch default and accepted params return their parsed body", async t => {
  t.mock.method(fetch, "default", async url => new fetch.Response(
    new URL(url).pathname === "/user" ? "" : '{"ok":true}', { status: 404 }));
  const options = { acceptStatusCodes: [404], buildDefault: () => "empty", buildError: () => "error" };
  assert.equal((await join({ id: 2 }, options)).user, "empty");
  assert.deepEqual((await join({ id: 2 }, { ...options, params: ["id"], on: undefined,
    url: "https://example.test/user/$1" })).user, { ok: true });
  assert.equal((await join({ id: 2 }, { ...options, acceptStatusCodes: [] })).user, "error");
});

test("cancellation does not invoke buildError", async t => {
  const controller = new AbortController();
  const buildError = t.mock.fn();
  t.mock.method(HttpClient.prototype, "request", async () => {
    controller.abort(new Error("stop"));
    throw new Error("failed");
  });
  await assert.rejects(combining({ id: 1 }, { signal: controller.signal,
    includes: [entry("user", { on: "id", buildError })] }), /stop/);
  assert.equal(buildError.mock.callCount(), 0);
});

test("builder exceptions are processing errors and release the session", async t => {
  t.mock.method(HttpClient.prototype, "request", async () => []);
  const buildError = t.mock.fn();
  await assert.rejects(join({ id: 2 }, { buildDefault() { throw new Error("builder"); }, buildError }), /builder/);
  assert.equal(buildError.mock.callCount(), 0);
  assert.equal(Object.keys(Session.data).length, 0);
});

test("invalid status codes and builders fail validation before requests", async t => {
  const send = t.mock.method(HttpClient.prototype, "request", async () => []);
  for (const bad of [404, ["404"], [99], [600], [404.5], [NaN], [null], Array(1)]) {
    await assert.rejects(join({ id: 1 }, { acceptStatusCodes: bad }), IncludingConfigError);
  }
  for (const bad of [{ buildError: "x" }, { buildDefault: true }]) {
    await assert.rejects(join({ id: 1 }, bad), IncludingConfigError);
  }
  assert.equal(send.mock.callCount(), 0);
});

test("list buildError preserves falsy values and reports the original failure to callbacks", async t => {
  t.mock.method(fetch, "default", async () => new fetch.Response("down", { status: 503 }));
  for (const value of [[], false, 0, "", null, undefined]) {
    const buildError = t.mock.fn(() => value);
    const onError = t.mock.fn(), onDone = t.mock.fn(), onSuccess = t.mock.fn();
    const result = await including({ onError, list: [
      entry("orders", { buildError, onDone, onSuccess, selects: ["id"] }),
    ] });
    assert.deepEqual(result, { orders: value });
    assert.equal(buildError.mock.callCount(), 1);
    assert.equal(onError.mock.callCount(), 1);
    const error = onError.mock.calls[0].arguments[0];
    assert.equal(error.status, 503);
    assert.equal(onDone.mock.callCount(), 1);
    assert.deepEqual(onDone.mock.calls[0].arguments, [error, null]);
    assert.equal(onSuccess.mock.callCount(), 0);
  }
});
