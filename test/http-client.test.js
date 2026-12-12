const assert = require("node:assert/strict");
const { test } = require("node:test");
const fetchPath = require.resolve("node-fetch");
const fetch = require(fetchPath);
const { Request, Response } = fetch;

// Exercise the package entry and build real node-fetch Request objects offline.
let respond;
require.cache[fetchPath].exports = Object.assign(
  (url, options) => respond(url, new Request(url, options)),
  fetch
);
const { combining, including, Include } = require("..");
const { Session } = require("../dist/models/Session");
const { promises: fs } = require("node:fs");
require.cache[fetchPath].exports = fetch;

const model = (name, options) => ({
  model: name,
  method: "GET",
  url: `https://example.test/${name}`,
  ...options,
});

test("entry headers override shared headers regardless of case at every depth", async () => {
  const shared = Object.freeze({ Authorization: "shared", "X-Trace": "trace" });
  const seen = {};
  respond = async (url, request) => {
    seen[new URL(url).pathname] = [request.headers.get("authorization"), request.headers.get("x-trace")];
    return new Response('{"id":1}');
  };
  await including({ headers: shared, list: [
    model("root", {
      headers: { authorization: "root" },
      includes: [model("child", { params: ["id"], headers: { AUTHORIZATION: "child" } })],
      branches: [model("branch", { headers: { aUtHoRiZaTiOn: "branch" } })],
    }),
    model("sibling"),
  ] });
  assert.deepEqual(seen, {
    "/root": ["root", "trace"], "/child": ["child", "trace"],
    "/branch": ["branch", "trace"], "/sibling": ["shared", "trace"],
  });
});

test("include builders keep authorization out of the URL and body", async () => {
  for (const build of [Include.buildIncludeQueryList, Include.buildIncludeQueryEach, Include.buildIncludeQueryEachByParams]) {
    const child = build({
      modelName: "child", methodIs: "POST", requestTo: "https://example.test/child",
      headerIs: { Authorization: "Bearer builder-secret" },
      queryIs: { page: 2 }, bodyIs: { active: true },
      valueFrom: "id", paramsFrom: ["id"], sendName: "id", mappingBy: "id",
    });
    const requests = [];
    respond = async (_, request) => {
      requests.push(request);
      return new Response("[]");
    };
    await combining({ id: 1 }, { includes: [child] });
    assert.equal(requests.length, 1, build.name);
    const [request] = requests;
    assert.equal(request.headers.get("authorization"), "Bearer builder-secret", build.name);
    assert.equal(request.url, "https://example.test/child?page=2", build.name);
    const body = await request.json();
    assert.equal(body.active, true);
    assert.doesNotMatch(JSON.stringify(body), /builder-secret/);
  }
});

test("a pre-aborted call rejects with its reason before sending HTTP", async () => {
  const before = Object.keys(Session.data);
  const reason = new Error("client disconnected");
  const controller = new AbortController();
  controller.abort(reason);
  let calls = 0;
  respond = async () => { calls++; return new Response("{}"); };

  await assert.rejects(including({ list: [model("root")], signal: controller.signal }), (error) => error === reason);
  await assert.rejects(combining({}, { includes: [model("child")], signal: controller.signal }), (error) => error === reason);
  assert.equal(calls, 0);
  assert.deepEqual(Object.keys(Session.data), before);
});

test("aborting a call cancels both root and nested HTTP and suppresses onError", { timeout: 1500 }, async (t) => {
  const before = Object.keys(Session.data);
  const controller = new AbortController();
  const reason = new Error("client disconnected");
  const onError = t.mock.fn();
  const pending = new Map();
  let childStarted;
  const ready = new Promise((resolve) => { childStarted = resolve; });
  respond = (url, request) => {
    const path = new URL(url).pathname;
    if (path === "/root") return Promise.resolve(new Response('{"id":1}'));
    pending.set(path, request.signal);
    if (path === "/child") childStarted();
    return new Promise((_, reject) => {
      request.signal?.addEventListener("abort", () => reject(request.signal.reason), { once: true });
    });
  };

  const operation = including({ signal: controller.signal, onError, list: [
    model("root", { includes: [model("child", { on: "id", each: true, default: "fallback" })] }),
    model("peer"),
  ] });
  const rejection = assert.rejects(operation, (error) => error === reason);
  await ready;
  controller.abort(reason);
  await rejection;

  assert.equal(pending.get("/child")?.aborted, true);
  assert.equal(pending.get("/peer")?.aborted, true);
  assert.equal(onError.mock.callCount(), 0);
  assert.deepEqual(Object.keys(Session.data), before);
});

test("cancelling during onSuccess prevents starting a descendant request", async () => {
  const controller = new AbortController();
  const paths = [];
  respond = async (url) => {
    paths.push(new URL(url).pathname);
    return new Response('{"id":1}');
  };
  const operation = combining({ id: 1 }, { signal: controller.signal, includes: [
    model("child", { on: "id", each: true, onSuccess: () => controller.abort(), includes: [
      model("descendant", { on: "id", each: true }),
    ] }),
  ] });

  await assert.rejects(operation, { name: "AbortError" });
  assert.deepEqual(paths, ["/child"]);
});

test("writes no log files", async (t) => {
  const mkdir = t.mock.method(fs, "mkdir", async () => {});
  const write = t.mock.method(fs, "writeFile", async () => {});
  respond = async () => new Response('{"ok":true}', { status: 200 });
  await including({ list: [model("root", { headers: { Authorization: "secret" } })] });
  assert.equal(mkdir.mock.callCount(), 0);
  assert.equal(write.mock.callCount(), 0);
});

test("accepts 202, 204 and 205, distinguishes empty responses and preserves text", async () => {
  const responses = new Map([
    ["/accepted", new Response('{"accepted":true}', { status: 202 })],
    ["/noContent", new Response(null, { status: 204 })],
    ["/reset", new Response(null, { status: 205 })],
    ["/empty", new Response("", { status: 200 })],
    ["/text", new Response("plain text", { status: 200 })],
    ["/jsonString", new Response('""', { status: 200 })],
  ]);
  respond = (url) => Promise.resolve(responses.get(new URL(url).pathname));
  const result = await including({
    list: [...responses.keys()].map((pathname) => model(pathname.slice(1))),
  });
  assert.deepEqual(result, {
    accepted: { accepted: true }, noContent: null, reset: null, empty: null,
    text: "plain text", jsonString: "",
  });
});

test("retains HTTP error status and body for non-2xx responses", async () => {
  const responses = new Map([
    ["/missing", new Response("not found", { status: 404 })],
    ["/notModified", new Response(null, { status: 304 })],
  ]);
  respond = (url) => Promise.resolve(responses.get(new URL(url).pathname));
  assert.deepEqual(await including({ list: [model("missing"), model("notModified")] }), {
    missing: { isError: true, error: { kind: "http", status: 404, message: "HTTP 404", error: "not found" } },
    notModified: { isError: true, error: { kind: "http", status: 304, message: "HTTP 304", error: "" } },
  });
});

test("serializes object and array bodies and preserves caller headers and raw payloads", async () => {
  const payloads = new Map();
  respond = async (url, request) => {
    payloads.set(new URL(url).pathname, [request.headers.get("content-type"), await request.text()]);
    return new Response(null, { status: 204 });
  };
  const headers = { "Content-Type": "application/vnd.example+json" };
  const body = { count: 0, enabled: false };
  await including({ list: [
    model("object", { method: "POST", body }),
    model("array", { method: "POST", body: [1, 2], headers }),
    model("text", { method: "POST", body: "raw text" }),
    model("buffer", { method: "POST", body: Buffer.from("raw bytes") }),
    model("form", { method: "POST", body: new URLSearchParams({ tag: "a b" }) }),
  ] });
  assert.deepEqual(payloads.get("/object"), ["application/json", '{"count":0,"enabled":false}']);
  assert.deepEqual(payloads.get("/array"), ["application/vnd.example+json", "[1,2]"]);
  assert.equal(payloads.get("/text")[1], "raw text");
  assert.equal(payloads.get("/buffer")[1], "raw bytes");
  assert.equal(payloads.get("/form")[1], "tag=a+b");
  assert.deepEqual(headers, { "Content-Type": "application/vnd.example+json" });
  assert.deepEqual(body, { count: 0, enabled: false });
});

test("appends encoded query parameters before a fragment without changing existing query", async () => {
  respond = (url) => Promise.resolve(new Response(JSON.stringify(url)));
  const list = [
    model("existing", { url: "https://example.test/items?sort=name%20asc#top", query: { id: [1, 2], term: "a#b&c" } }),
    model("trailing", { url: "https://example.test/items?", query: { id: 1 } }),
    model("ampersand", { url: "https://example.test/items?x=1&", query: { id: 1 } }),
    model("empty", { url: "https://example.test/items#top", query: {} }),
  ];
  assert.deepEqual(await including({ list }), {
    existing: "https://example.test/items?sort=name%20asc&id[]=1&id[]=2&term=a%23b%26c#top",
    trailing: "https://example.test/items?id=1",
    ampersand: "https://example.test/items?x=1&id=1",
    empty: "https://example.test/items#top",
  });
});

test("a no-content include maps to null without traversing selectors or nested includes", async () => {
  const calls = [];
  let payload;
  respond = async (url, request) => {
    const path = new URL(url).pathname;
    calls.push(path);
    if (path === "/root") return new Response('{"id":1}');
    payload = await request.json();
    return new Response(null, { status: 204 });
  };
  const result = await including({ list: [
    model("root", { includes: [
      model("child", {
        method: "POST", on: "id", foreign: "parentId", body: { enabled: true },
        each: true, at: "data.items", selects: ["name"], includes: [model("nested")],
        default: "fallback",
      }),
    ] }),
  ] });
  assert.deepEqual(result, { root: { id: 1, child: null } });
  assert.deepEqual(payload, { enabled: true, parentId: 1 });
  assert.deepEqual(calls, ["/root", "/child"]);
});

test("buildHeaders replaces shared headers and keeps the last spelling of each name", async () => {
  let headers;
  respond = async (_, request) => {
    headers = request.headers;
    return new Response("[]");
  };
  await combining({ uid: 1 }, {
    headers: { Authorization: "shared", "X-Trace": "not inherited" },
    includes: [model("child", {
      on: "uid", foreign: "id", local: "id",
      buildHeaders: () => ({ Authorization: "first", authorization: "second" }),
    })],
  });
  assert.equal(headers.get("authorization"), "second");
  assert.equal(headers.has("x-trace"), false);
});

test("timeouts while reading the response body are reported as ETIMEDOUT", async () => {
  respond = async () => ({
    status: 200,
    async text() { throw new fetch.FetchError("slow body", "body-timeout"); },
  });
  const result = await including({ list: [model("slow")] });
  assert.equal(result.slow.error.kind, "timeout");
  assert.equal(result.slow.error.code, "ETIMEDOUT");
});
