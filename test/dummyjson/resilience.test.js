// Failures inside include trees, combining, concurrency and session cleanup.
const assert = require("node:assert/strict");
const { test, describe } = require("node:test");
const { including, combining } = require("../..");
const { Session } = require("../../dist/models/Session");
const { useDummyJson, closedPortUrl } = require("../helpers/dummyjson-server");
const { db, index, select } = require("../helpers/dummyjson-data");

const dj = useDummyJson();
const get = (model, route, extra = {}) => ({ model, method: "GET", url: dj.api + route, ...extra });
const sessionCount = () => Object.keys(Session.data).length;

describe("failures inside include trees", () => {
  test("rows whose include 404s get `default`, the rest resolve", async () => {
    // Post ids 191-230 used as user ids: 191-208 exist, 209-230 do not.
    const result = await including({
      list: [
        get("posts", "/posts", {
          query: { limit: 40, skip: 190, select: "id" },
          at: "posts",
          includes: [get("sameIdUser", "/users/$1", { params: ["id"], query: { select: "id" }, default: "missing" })],
        }),
      ],
    });
    for (const post of result.posts) {
      assert.deepEqual(post.sameIdUser, post.id <= db.users.length ? { id: post.id } : "missing", `post ${post.id}`);
    }
  });

  test("an include timeout uses `default` without failing the parent", async () => {
    const result = await including({
      list: [
        get("user", "/users/1", {
          query: { select: "id" },
          includes: [
            get("slow", "/users/$1", { params: ["id"], query: { delay: 1500 }, timeout: 150, default: "timed out" }),
            get("fast", "/users/$1", { params: ["id"], query: { select: "firstName" } }),
          ],
        }),
      ],
    });
    assert.deepEqual(result.user, { id: 1, slow: "timed out", fast: select(index.user.get(1), ["firstName"]) });
  });

  test("a refused include connection uses `default`", async () => {
    const down = await closedPortUrl();
    const result = await including({
      list: [get("todo", "/todos/1", { includes: [{ model: "owner", method: "GET", url: `${down}/users/$1`, params: ["userId"], default: "offline" }] })],
    });
    assert.deepEqual(result.todo, { ...index.todo.get(1), owner: "offline" });
  });

  test("a failure three levels down only affects its own field", async () => {
    const result = await including({
      list: [
        get("post", "/posts/2", {
          query: { select: "userId" },
          includes: [
            get("author", "/users/$1", {
              params: ["userId"],
              query: { select: "id" },
              includes: [
                get("carts", "/carts/user/$1", {
                  params: ["id"],
                  at: "carts",
                  query: { select: "id" },
                  includes: [get("broken", "/carts/$1/nothing", { params: ["id"], default: "x" })],
                }),
              ],
            }),
          ],
        }),
      ],
    });
    const userId = index.post.get(2).userId;
    assert.deepEqual(result.post.author, {
      id: userId,
      carts: (index.cartsByUser.get(userId) ?? []).map((c) => ({ id: c.id, broken: "x" })),
    });
  });

  test("a throwing buildQuery fails only its top-level model", async () => {
    const boom = new Error("cannot build");
    const result = await including({
      list: [
        get("bad", "/posts/1", { includes: [get("author", "/users", { on: "userId", local: "id", buildQuery: () => { throw boom; } })] }),
        get("good", "/posts/2", { query: { select: "id" } }),
      ],
    });
    assert.deepEqual(result.bad, { error: boom });
    assert.deepEqual(result.good, { id: 2 });
  });

  test("a failed batched include sets every row to `default`", async () => {
    const result = await including({
      list: [
        get("todos", "/todos", {
          query: { limit: 5 },
          at: "todos",
          includes: [get("owner", "/http/503/down", { on: "userId", local: "id", default: "n/a" })],
        }),
      ],
    });
    assert.deepEqual(result.todos.map((t) => t.owner), Array(5).fill("n/a"));
  });
});

describe("combining", () => {
  test("joins onto an object you already have", async () => {
    const draft = { title: "Draft", userId: 42, productIds: [1, 2, 3] };
    const result = await combining(draft, {
      includes: [
        get("author", "/users/$1", { params: ["userId"], query: { select: "firstName" } }),
        get("products", "/products", { at: "products", on: "productIds", local: "id", buildQuery: () => ({ limit: 0, select: "title" }) }),
      ],
    });
    assert.deepEqual(result, {
      ...draft,
      author: select(index.user.get(42), ["firstName"]),
      products: [1, 2, 3].map((id) => select(index.product.get(id), ["title"])),
    });
  });

  test("joins onto an array of rows", async () => {
    const rows = db.comments.slice(0, 25).map((c) => ({ commentId: c.id, postId: c.postId }));
    const result = await combining(rows, {
      includes: [
        get("post", "/posts", { at: "posts", on: "postId", local: "id", buildQuery: () => ({ limit: 0, select: "title" }) }),
      ],
    });
    assert.deepEqual(result, rows.map((r) => ({ ...r, post: select(index.post.get(r.postId), ["title"]) })));
  });

  test("with no includes the data comes back equal", async () => {
    for (const row of [index.user.get(1), index.product.get(1), index.recipe.get(1), index.cart.get(1)]) {
      assert.deepEqual(await combining(row, { includes: [] }), row);
    }
  });

  test("scalar input is returned as is", async () => {
    for (const value of [null, 0, "text", true]) {
      assert.equal(await combining(value, { includes: [get("x", "/users/$1", { params: ["id"] })] }), value);
    }
  });
});

describe("concurrency and cleanup", () => {
  test("50 parallel calls each get their own results", async () => {
    const ids = db.posts.slice(0, 50).map((p) => p.id);
    const results = await Promise.all(
      ids.map((id) =>
        including({
          list: [
            get("post", `/posts/${id}`, {
              query: { select: "userId", delay: id % 20 },
              includes: [get("author", "/users/$1", { params: ["userId"], query: { select: "username" } })],
            }),
          ],
        })
      )
    );
    results.forEach((result, i) => {
      const post = index.post.get(ids[i]);
      assert.deepEqual(result.post, { id: post.id, userId: post.userId, author: select(index.user.get(post.userId), ["username"]) });
    });
  });

  test("parallel calls do not share headers or replaces", dj.offline, async () => {
    const calls = Array.from({ length: 20 }, (_, i) => i + 1);
    await Promise.all(
      calls.map((n) =>
        including({
          headers: { "x-call": String(n) },
          replaces: { "{user}": String(n) },
          list: [
            get("user", "/users/{user}", {
              query: { select: "id", delay: (n * 13) % 30 },
              includes: [get("todos", "/users/$1/todos", { params: ["id"] })],
            }),
          ],
        })
      )
    );
    for (const n of calls) {
      const mine = dj.requests.filter((r) => r.headers["x-call"] === String(n));
      assert.deepEqual(mine.map((r) => r.path).sort(), [`/users/${n}`, `/users/${n}/todos`].sort());
    }
  });

  test("sessions are cleared after success, failure and rejection", async () => {
    const before = sessionCount();
    await Promise.allSettled([
      including({ list: [get("ok", "/users/1")] }),
      including({ list: [get("fail", "/users/0")] }),
      including({ list: [{ model: "reject", method: "GET" }] }),
      including({ list: [get("t", "/users/1", { query: { delay: 400 }, timeout: 50 })] }),
      combining({ userId: 1 }, { includes: [get("a", "/users/$1", { params: ["userId"] })] }),
      combining([{ id: 1 }], { includes: [get("a", "/nope/$1", { params: ["id"] })] }),
    ]);
    assert.equal(sessionCount(), before);
  });

  test("100 sequential calls leave no sessions behind", async () => {
    const before = sessionCount();
    for (let i = 1; i <= 100; i++) {
      await including({ list: [get("todo", `/todos/${i}`, { query: { select: "id" } })] });
    }
    assert.equal(sessionCount(), before);
  });
});
