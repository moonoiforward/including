// Request options (methods, bodies, headers, replaces, timeout, sessions,
// callbacks) and how errors are reported.
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { including, combining } = require("../..");
const { useJsonPlaceholder, data, requests, byId, where, pick, sentIds, batch, get, API } = require("../helpers/jsonplaceholder");

useJsonPlaceholder();

describe("parallel entries and errors", () => {
  test("a 404 entry does not stop the others", async () => {
    const result = await including({
      list: [get("missing", "/posts/9999"), get("ok", "/posts/1", { selects: ["id"] }), get("user", "/users/2", { selects: ["name"] })],
    });
    assert.deepEqual(result, {
      missing: { isError: true, error: { status: 404, error: "{}" } },
      ok: { id: 1 },
      user: { name: "Ervin Howell" },
    });
  });

  test("an unknown route is a 404 too", async () => {
    const result = await including({ list: [get("x", "/no-such-route")] });
    assert.equal(result.x.isError, true);
    assert.equal(result.x.error.status, 404);
  });

  test("a timeout is reported as an error for that entry only", async () => {
    const result = await including({ list: [get("slow", "/photos", { timeout: 1 }), get("ok", "/users/1", { selects: ["id"] })] });
    assert.equal(result.slow.isError, true);
    assert.deepEqual(result.ok, { id: 1 });
  });

  test("onDone receives the result, onSuccess the request and data", async () => {
    const seen = [];
    await including({
      list: [
        get("post", "/posts/3", {
          selects: ["id"],
          onSuccess: (err, request, body) => seen.push(["success", err, request.url, body.id]),
          onDone: (err, result) => seen.push(["done", err, result]),
        }),
      ],
    });
    assert.deepEqual(seen, [
      ["success", null, `${API}/posts/3`, 3],
      ["done", null, { id: 3 }],
    ]);
  });
});

describe("write methods", () => {
  test("POST: includes run on the created row", async () => {
    const result = await including({
      list: [get("created", "/posts", { method: "POST", body: { title: "t", userId: 2 }, includes: [get("author", "/users/$1", { params: ["userId"], selects: ["id", "name"] })] })],
    });
    assert.deepEqual(result.created, { title: "t", userId: 2, id: 101, author: { id: 2, name: "Ervin Howell" } });
    assert.equal(requests[0].headers["content-type"], "application/json");
    assert.deepEqual(requests[0].body, { title: "t", userId: 2 });
  });

  test("PATCH then a batched include on the patched row", async () => {
    const result = await including({
      list: [get("post", "/posts/12", { method: "PATCH", body: { userId: 7 }, includes: [batch("author", "users", "userId", { selects: ["id", "username"] })] })],
    });
    assert.equal(result.post.userId, 7);
    assert.deepEqual(result.post.author, pick(byId("users", 7), ["id", "username"]));
  });

  test("PUT and DELETE in parallel", async () => {
    const result = await including({
      list: [get("put", "/todos/5", { method: "PUT", body: { title: "x", completed: true } }), get("deleted", "/todos/5", { method: "DELETE" })],
    });
    assert.deepEqual(result, { put: { title: "x", completed: true, id: 5 }, deleted: {} });
    assert.deepEqual(requests.map((r) => r.method).sort(), ["DELETE", "PUT"]);
  });
});

describe("headers, replaces and sessions", () => {
  test("call headers reach every request; entry headers override them", async () => {
    await including({
      headers: { "x-app": "tests", "x-level": "call" },
      list: [get("post", "/posts/1", { headers: { "x-level": "entry" }, includes: [batch("author", "users", "userId")] })],
    });
    assert.equal(requests[0].headers["x-app"], "tests");
    assert.equal(requests[0].headers["x-level"], "entry");
    assert.equal(requests[1].headers["x-app"], "tests");
  });

  test("replaces fills a placeholder in every URL", async () => {
    const result = await including({
      replaces: { "{jp}": API },
      list: [{ model: "post", method: "GET", url: "{jp}/posts/2", includes: [{ model: "author", method: "GET", url: "{jp}/users/$1", params: ["userId"], selects: ["id"] }] }],
    });
    assert.deepEqual(result.post.author, { id: 1 });
    requests.forEach((r) => assert.ok(!r.path.includes("{jp}")));
  });

  test("a session value fills $name in an include query", async () => {
    const result = await including({
      list: [
        get("user", "/users/3", {
          selects: ["id", "posts"],
          sessions: { id: "uid" },
          includes: [get("posts", "/posts", { query: { userId: "$uid", _limit: 2 }, on: "id", foreign: "userId", each: true, selects: ["id"] })],
        }),
      ],
    });
    assert.deepEqual(result.user.posts, where("posts", "userId", 3).slice(0, 2).map((p) => ({ id: p.id })));
    assert.equal(requests[1].query.getAll("userId")[0], "3");
  });

  test("combining accepts headers and replaces", async () => {
    const result = await combining([{ userId: 1 }, { userId: 2 }], {
      headers: { "x-from": "combining" },
      replaces: { "{jp}": API },
      includes: [{ model: "author", method: "GET", url: "{jp}/users", on: "userId", foreign: "id", local: "id", duplicate: false, selects: ["id"] }],
    });
    assert.deepEqual(result.map((r) => r.author), [{ id: 1 }, { id: 2 }]);
    assert.equal(requests[0].headers["x-from"], "combining");
    assert.deepEqual(sentIds(requests[0]), [1, 2]);
  });

  test("the same config can run twice with the same result", async () => {
    const config = { list: [get("posts", "/posts", { query: { id: [1, 2] }, includes: [batch("author", "users", "userId", { selects: ["id"] })] })] };
    const first = await including(config);
    const second = await including(config);
    assert.deepEqual(first, second);
    assert.equal(data.users.length, 10);
  });
});
