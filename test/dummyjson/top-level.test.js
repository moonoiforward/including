// Top-level requests in `list`: single items, wrapped lists, paging,
// parallel models, callbacks and HTTP outcomes.
const assert = require("node:assert/strict");
const { test, describe } = require("node:test");
const { including } = require("../..");
const { useDummyJson, closedPortUrl } = require("../helpers/dummyjson-server");
const { db, select } = require("../helpers/dummyjson-data");

const dj = useDummyJson();
const COLLECTIONS = ["users", "posts", "comments", "products", "carts", "todos", "recipes"];
const entry = (model, route, extra = {}) => ({ model, method: "GET", url: dj.api + route, ...extra });

describe("single items survive the round trip unchanged", () => {
  for (const name of COLLECTIONS) {
    const rows = db[name];
    for (const row of [rows[0], rows[Math.floor(rows.length / 2)], rows[rows.length - 1]]) {
      test(`${name}/${row.id}`, async () => {
        const result = await including({ list: [entry("item", `/${name}/${row.id}`)] });
        assert.deepEqual(result, { item: row });
      });
    }
  }
});

describe("whole collections through `at`", () => {
  for (const name of COLLECTIONS) {
    test(`every ${name} row matches the fixture`, async () => {
      const result = await including({
        list: [entry(name, `/${name}`, { query: { limit: 0 }, at: name })],
      });
      assert.deepEqual(result[name], db[name]);
    });
  }
});

test("without `at` the list envelope is kept", async () => {
  const result = await including({ list: [entry("page", "/todos", { query: { limit: 3, skip: 10 } })] });
  assert.deepEqual(result.page, {
    todos: db.todos.slice(10, 13),
    total: db.todos.length,
    skip: 10,
    limit: 3,
  });
});

test("`at` can read a nested scalar", async () => {
  const result = await including({ list: [entry("total", "/users", { query: { limit: 1 }, at: "total" })] });
  assert.equal(result.total, db.users.length);
});

test("`at` with a deep path into an item", async () => {
  const result = await including({ list: [entry("geo", "/users/1", { at: "address.coordinates" })] });
  assert.deepEqual(result.geo, db.users[0].address.coordinates);
});

test("`at` with a missing path gives null", async () => {
  const result = await including({ list: [entry("x", "/users/1", { at: "address.nothing.here" })] });
  assert.equal(result.x, null);
});

describe("paging through users 25 at a time", () => {
  const size = 25;
  for (let skip = 0; skip < db.users.length; skip += size) {
    test(`skip ${skip}`, async () => {
      const result = await including({
        list: [entry("page", "/users", { query: { limit: size, skip, select: "firstName,lastName" }, at: "users" })],
      });
      assert.deepEqual(result.page, db.users.slice(skip, skip + size).map((u) => select(u, ["firstName", "lastName"])));
    });
  }
});

test("every collection in one call, keyed by model", async () => {
  const list = COLLECTIONS.map((name) => entry(name, `/${name}`, { query: { limit: 5, select: "id" }, at: name }));
  const result = await including({ list });
  assert.deepEqual(Object.keys(result).sort(), [...COLLECTIONS].sort());
  for (const name of COLLECTIONS) {
    assert.deepEqual(result[name], db[name].slice(0, 5).map((r) => ({ id: r.id })));
  }
});

test("forty parallel entries for different ids", async () => {
  const ids = db.posts.slice(0, 40).map((p) => p.id);
  const list = ids.map((id) => entry(`post${id}`, `/posts/${id}`, { query: { select: "title" } }));
  const result = await including({ list });
  for (const id of ids) {
    assert.deepEqual(result[`post${id}`], { id, title: db.posts[id - 1].title });
  }
});

test("sorted and filtered lists keep the server's order", async () => {
  const result = await including({
    list: [
      entry("oldest", "/users", { query: { limit: 5, sortBy: "age", order: "desc", select: "age" }, at: "users" }),
      entry("brown", "/users/filter", { query: { key: "hair.color", value: "Brown", limit: 0, select: "hair" }, at: "users" }),
    ],
  });
  const byAge = [...db.users].sort((a, b) => b.age - a.age).slice(0, 5);
  assert.deepEqual(result.oldest.map((u) => u.id), byAge.map((u) => u.id));
  assert.deepEqual(
    result.brown.map((u) => u.id),
    db.users.filter((u) => u.hair.color === "Brown").map((u) => u.id)
  );
});

test("an empty list resolves to an empty object", async () => {
  assert.deepEqual(await including({ list: [] }), {});
});

test("a plain array response (tag list) is returned as an array", async () => {
  const result = await including({ list: [entry("tags", "/posts/tag-list")] });
  assert.deepEqual(result.tags, db.postTags.map((t) => t.slug));
});

test("an array of objects without `at` stays an array", async () => {
  const result = await including({ list: [entry("categories", "/products/categories")] });
  assert.deepEqual(result.categories, db.productCategories);
});

describe("HTTP outcomes", () => {
  test("404 JSON becomes { isError, error } with the body text", async () => {
    const result = await including({ list: [entry("missing", "/users/9999")] });
    assert.equal(result.missing.isError, true);
    assert.equal(result.missing.error.status, 404);
    assert.deepEqual(JSON.parse(result.missing.error.error), { message: "User with id '9999' not found" });
  });

  test("400 for an invalid id", async () => {
    const result = await including({ list: [entry("bad", "/posts/abc")] });
    assert.equal(result.bad.error.status, 400);
    assert.match(result.bad.error.error, /Invalid post id 'abc'/);
  });

  test("an HTML 404 page is kept as text in the error", async () => {
    const result = await including({ list: [entry("nope", "/no-such-route")] });
    assert.equal(result.nope.error.status, 404);
    assert.match(result.nope.error.error, /<!DOCTYPE html>/);
  });

  for (const status of [400, 401, 403, 404, 409, 422, 429, 500, 502, 503]) {
    test(`/http/${status} is an error`, async () => {
      const result = await including({ list: [entry("r", `/http/${status}/failed`)] });
      assert.equal(result.r.isError, true);
      assert.equal(result.r.error.status, status);
    });
  }

  for (const status of [200, 201, 202]) {
    test(`/http/${status} succeeds with its JSON body`, async () => {
      const result = await including({ list: [entry("r", `/http/${status}/fine`)] });
      assert.deepEqual(result.r, { status, message: "fine" });
    });
  }

  test("204 No Content gives null", async () => {
    const result = await including({ list: [entry("r", "/http/204")] });
    assert.equal(result.r, null);
  });

  test("one failure does not affect sibling entries", async () => {
    const result = await including({
      list: [entry("ok", "/users/1", { query: { select: "firstName" } }), entry("bad", "/users/0"), entry("ok2", "/todos/1")],
    });
    assert.deepEqual(result.ok, { id: 1, firstName: db.users[0].firstName });
    assert.equal(result.bad.isError, true);
    assert.deepEqual(result.ok2, db.todos[0]);
  });

  test("a refused connection becomes an error result", async () => {
    const url = await closedPortUrl();
    const result = await including({ list: [{ model: "down", method: "GET", url: `${url}/users/1` }] });
    assert.equal(result.down.isError, true);
    assert.equal(result.down.error.kind, "network");
    assert.equal(result.down.error.code, "ECONNREFUSED");
    assert.equal(result.down.error.status, undefined);
  });

  test("a slow response past `timeout` becomes an error result", async () => {
    const result = await including({
      list: [entry("slow", "/users/1", { query: { delay: 1500 }, timeout: 200 })],
    });
    assert.equal(result.slow.isError, true);
    assert.equal(result.slow.error.kind, "timeout");
    assert.equal(result.slow.error.code, "ETIMEDOUT");
    assert.match(result.slow.error.message, /timeout/i);
  });

  test("the call-level timeout applies to every entry", async () => {
    const result = await including({
      timeout: 1500,
      list: [entry("slow", "/users/1", { query: { delay: 4000 } }), entry("fast", "/users/2", { query: { select: "id" } })],
    });
    assert.equal(result.slow.isError, true);
    assert.deepEqual(result.fast, { id: 2 });
  });

  test("an entry timeout overrides the call-level timeout", async () => {
    const result = await including({
      timeout: 100,
      list: [entry("patient", "/users/1", { query: { delay: 400, select: "id" }, timeout: 3000 })],
    });
    assert.deepEqual(result.patient, { id: 1 });
  });
});

describe("configuration errors reject the call", () => {
  for (const url of [undefined, "", "   "]) {
    test(`url ${JSON.stringify(url)}`, async () => {
      await assert.rejects(
        including({ list: [{ model: "x", method: "GET", url }] }),
        (error) => error.name === "IncludingConfigError" && /list\[0\] \("x"\): `url` must be a non-empty string/.test(error.message)
      );
      assert.equal(dj.requests.length, 0);
    });
  }

  test("a bad entry rejects before any entry is sent", async () => {
    let finished = false;
    await assert.rejects(
      including({
        list: [
          entry("slow", "/users/1", { query: { delay: 150 }, onDone: () => (finished = true) }),
          { model: "broken", method: "GET" },
        ],
      }),
      { name: "IncludingConfigError" }
    );
    assert.equal(finished, false);
    assert.equal(dj.requests.length, 0);
  });

});

describe("callbacks", () => {
  test("onSuccess receives the request and the raw response", async () => {
    const calls = [];
    await including({
      list: [entry("user", "/users/3", { query: { select: "firstName" }, onSuccess: (...args) => calls.push(args) })],
    });
    assert.equal(calls.length, 1);
    const [err, request, data] = calls[0];
    assert.equal(err, null);
    assert.equal(request.url, `${dj.api}/users/3`);
    assert.equal(request.method, "GET");
    assert.deepEqual(request.query, { select: "firstName" });
    assert.deepEqual(data, { id: 3, firstName: db.users[2].firstName });
  });

  test("onDone receives (null, result) on success", async () => {
    const calls = [];
    const result = await including({
      list: [entry("todo", "/todos/7", { onDone: (...args) => calls.push(args) })],
    });
    assert.deepEqual(calls, [[null, result.todo]]);
  });

  test("onDone receives (error, null) on HTTP failure", async () => {
    const calls = [];
    await including({ list: [entry("todo", "/todos/99999", { onDone: (...args) => calls.push(args) })] });
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0].status, 404);
    assert.equal(calls[0][1], null);
  });

  test("onSuccess is not called when the request fails", async () => {
    let called = false;
    await including({ list: [entry("x", "/users/0", { onSuccess: () => (called = true) })] });
    assert.equal(called, false);
  });

  test("throwing and rejecting callbacks do not change the result", async () => {
    const result = await including({
      list: [
        entry("a", "/users/1", { query: { select: "id" }, onSuccess: () => { throw new Error("boom"); } }),
        entry("b", "/users/2", { query: { select: "id" }, onDone: () => Promise.reject(new Error("later")) }),
        entry("c", "/users/3", { query: { select: "id" }, onDone: () => { throw new Error("sync"); } }),
      ],
    });
    assert.deepEqual(result, { a: { id: 1 }, b: { id: 2 }, c: { id: 3 } });
  });
});
