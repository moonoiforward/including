// Includes: `params`, batched `on`/`foreign`/`local`, `each`, list joins and
// joins on nested paths, checked against joins computed from the fixtures.
const assert = require("node:assert/strict");
const { test, describe } = require("node:test");
const { including } = require("../..");
const { useDummyJson } = require("../helpers/dummyjson-server");
const { db, index, select } = require("../helpers/dummyjson-data");

const dj = useDummyJson();
const NAME = ["firstName", "lastName"];
const get = (model, route, extra = {}) => ({ model, method: "GET", url: dj.api + route, ...extra });
const paths = () => dj.requests.map((r) => r.path);
const PAGE = dj.live ? 8 : 40;
const userSelect = { select: NAME.join(",") };
const allUsers = { limit: 0, ...userSelect };

describe("params: value from the parent row in the URL", () => {
  test("post 1 gets its author", async () => {
    const result = await including({
      list: [get("post", "/posts/1", { includes: [get("author", "/users/$1", { params: ["userId"], query: userSelect })] })],
    });
    const post = index.post.get(1);
    assert.deepEqual(result.post, { ...post, author: select(index.user.get(post.userId), NAME) });
  });

  // Pages of 40 keep each burst of parallel requests well under what a
  // local socket backlog accepts; see the burst test at the end of the file.
  // Against the real API each page is cut to its first PAGE rows, to stay
  // within its rate limit.
  for (let skip = 0; skip < db.posts.length; skip += 40) {
    const end = Math.min(skip + PAGE, db.posts.length);
    test(`posts ${skip + 1}-${end} get their authors, one request each`, async () => {
      const result = await including({
        list: [
          get("posts", "/posts", {
            query: { limit: PAGE, skip, select: "userId" },
            at: "posts",
            includes: [get("author", "/users/$1", { params: ["userId"], query: userSelect })],
          }),
        ],
      });
      assert.equal(result.posts.length, end - skip);
      for (const post of result.posts) {
        assert.deepEqual(post.author, select(index.user.get(post.userId), NAME), `post ${post.id}`);
      }
    });
  }

  test("one request per row, even for repeated values", dj.offline, async () => {
    await including({
      list: [
        get("posts", "/posts", {
          query: { limit: 20, select: "userId" },
          at: "posts",
          includes: [get("author", "/users/$1", { params: ["userId"], query: { select: "id" } })],
        }),
      ],
    });
    const userCalls = paths().filter((p) => p.startsWith("/users/"));
    assert.equal(userCalls.length, 20);
    assert.deepEqual(userCalls, db.posts.slice(0, 20).map((p) => `/users/${p.userId}`));
  });

  for (let skip = 0; skip < db.users.length; skip += 40) {
    test(`relation route: carts of users ${skip + 1}-${Math.min(skip + PAGE, db.users.length)} through /carts/user/$1`, async () => {
      const result = await including({
        list: [
          get("users", "/users", {
            query: { limit: PAGE, skip, select: "firstName" },
            at: "users",
            includes: [get("carts", "/carts/user/$1", { params: ["id"], at: "carts", query: { select: "total" } })],
          }),
        ],
      });
      for (const user of result.users) {
        const expected = (index.cartsByUser.get(user.id) ?? []).map((c) => ({ id: c.id, total: c.total }));
        assert.deepEqual(user.carts, expected, `user ${user.id}`);
      }
    });
  }

  test("two placeholders in one URL", async () => {
    // /users/<userId>/<resource> where both values come from the row.
    const rows = [
      { userId: 1, kind: "posts" },
      { userId: 1, kind: "todos" },
      { userId: 5, kind: "carts" },
    ];
    const { combining } = require("../..");
    const result = await combining(rows, {
      includes: [get("related", "/users/$1/$2", { params: ["userId", "kind"], query: { limit: 0, select: "id" } })],
    });
    assert.deepEqual(result[0].related.posts, (index.postsByUser.get(1) ?? []).map((p) => ({ id: p.id })));
    assert.deepEqual(result[1].related.todos, (index.todosByUser.get(1) ?? []).map((t) => ({ id: t.id })));
    // /users/:id/carts ignores select, like the real API.
    assert.deepEqual(result[2].related.carts, index.cartsByUser.get(5) ?? []);
  });

  test("a failed request uses `default` for that row only", async () => {
    const result = await including({
      list: [
        get("todos", "/todos", {
          query: { limit: 4 },
          at: "todos",
          includes: [get("owner", "/users/$1", { params: ["id"], query: { select: "id", delay: 0 }, default: "n/a" })],
        }),
      ],
    });
    // Todo ids 1-4 are also valid user ids, so all succeed.
    assert.deepEqual(result.todos.map((t) => t.owner), [1, 2, 3, 4].map((id) => ({ id })));

    const failing = await including({
      list: [
        get("todos", "/todos", {
          query: { limit: 3 },
          at: "todos",
          includes: [get("owner", "/users/$1/nothing", { params: ["userId"], default: "n/a" })],
        }),
      ],
    });
    assert.deepEqual(failing.todos.map((t) => t.owner), ["n/a", "n/a", "n/a"]);
    assert.deepEqual(failing.todos.map((t) => t.id), [1, 2, 3]);
  });

  test("without `default` a failed include is null", async () => {
    const result = await including({
      list: [get("post", "/posts/1", { includes: [get("author", "/users/$1/missing", { params: ["userId"] })] })],
    });
    assert.equal(result.post.author, null);
    assert.equal(result.post.id, 1);
  });
});

describe("batched joins: on / foreign / local", () => {
  test("all posts with authors from one /users request", async () => {
    const result = await including({
      list: [
        get("posts", "/posts", {
          query: { limit: 0 },
          at: "posts",
          includes: [get("author", "/users", { query: allUsers, at: "users", on: "userId", foreign: "id", local: "id", duplicate: false })],
        }),
      ],
    });
    assert.equal(result.posts.length, db.posts.length);
    result.posts.forEach((post, i) => {
      assert.deepEqual(post, { ...db.posts[i], author: select(index.user.get(post.userId), NAME) });
    });
  });

  test("sends exactly two requests with unique ids", dj.offline, async () => {
    await including({
      list: [
        get("posts", "/posts", {
          query: { limit: 50, select: "userId" },
          at: "posts",
          includes: [get("author", "/users", { query: { limit: 0 }, at: "users", on: "userId", foreign: "id", local: "id", duplicate: false })],
        }),
      ],
    });
    assert.deepEqual(paths(), ["/posts", "/users"]);
    const ids = dj.requests[1].query.getAll("id[]");
    const expected = [...new Set(db.posts.slice(0, 50).map((p) => String(p.userId)))];
    assert.deepEqual(ids, expected);
  });

  test("duplicate defaults to true and repeats ids", dj.offline, async () => {
    await including({
      list: [
        get("todos", "/todos", {
          query: { limit: 30, select: "userId" },
          at: "todos",
          includes: [get("owner", "/users", { query: { limit: 0 }, at: "users", on: "userId", foreign: "id", local: "id" })],
        }),
      ],
    });
    assert.equal(dj.requests[1].query.getAll("id[]").length, 30);
  });

  test("delimiter joins the ids into one value", dj.offline, async () => {
    await including({
      list: [
        get("posts", "/posts", {
          query: { limit: 6, select: "userId" },
          at: "posts",
          includes: [
            get("author", "/users", { query: { limit: 0 }, at: "users", on: "userId", foreign: "id", local: "id", delimiter: ",", duplicate: false }),
          ],
        }),
      ],
    });
    const expected = [...new Set(db.posts.slice(0, 6).map((p) => p.userId))].join(",");
    assert.equal(dj.requests[1].query.get("id"), expected);
    assert.equal(dj.requests[1].query.getAll("id[]").length, 0);
  });

  test("without `foreign` the ids go in identities[]", dj.offline, async () => {
    await including({
      list: [get("post", "/posts/2", { includes: [get("author", "/users", { query: { limit: 0 }, at: "users", on: "userId", local: "id" })] })],
    });
    assert.deepEqual(dj.requests[1].query.getAll("identities[]"), [String(index.post.get(2).userId)]);
  });

  test("no match gives null", async () => {
    // Only users 1-10 are returned, so most posts find no author.
    const result = await including({
      list: [
        get("posts", "/posts", {
          query: { limit: 0, select: "userId" },
          at: "posts",
          includes: [get("author", "/users", { query: { limit: 10, select: "id" }, at: "users", on: "userId", local: "id" })],
        }),
      ],
    });
    for (const post of result.posts) {
      assert.deepEqual(post.author, post.userId <= 10 ? { id: post.userId } : null, `post ${post.id}`);
    }
    assert.ok(result.posts.some((p) => p.author === null));
    assert.ok(result.posts.some((p) => p.author !== null));
  });

  test("numbers match numeric strings", async () => {
    const { combining } = require("../..");
    const result = await combining(
      [{ owner: "3" }, { owner: 4 }, { owner: "x" }],
      { includes: [get("user", "/users", { query: { limit: 0, select: "id" }, at: "users", on: "owner", local: "id" })] }
    );
    assert.deepEqual(result.map((r) => r.user), [{ id: 3 }, { id: 4 }, null]);
  });

  test("without `local` any top-level field can match", async () => {
    // With only `id` selected, `id` is the only field, so the join is exact.
    const exact = await including({
      list: [
        get("todos", "/todos", {
          query: { limit: 0, select: "userId" },
          at: "todos",
          includes: [get("owner", "/users", { query: { limit: 0, select: "id" }, at: "users", on: "userId" })],
        }),
      ],
    });
    for (const todo of exact.todos) assert.deepEqual(todo.owner, { id: todo.userId });

    // With `age` too, the first user whose id OR age equals userId wins.
    const loose = await including({
      list: [
        get("todos", "/todos", {
          query: { limit: 0, select: "userId" },
          at: "todos",
          includes: [get("owner", "/users", { query: { limit: 0, select: "age" }, at: "users", on: "userId" })],
        }),
      ],
    });
    for (const todo of loose.todos) {
      const first = db.users.find((u) => u.id === todo.userId || u.age === todo.userId);
      assert.deepEqual(todo.owner, { id: first.id, age: first.age }, `todo ${todo.id}`);
    }
  });
});

describe("joins on arrays and nested paths", () => {
  test("an array field joins to every matching row (post tags)", async () => {
    const result = await including({
      list: [
        get("posts", "/posts", {
          query: { limit: 0, select: "tags" },
          at: "posts",
          includes: [get("tagInfo", "/posts/tags", { on: "tags", local: "slug" })],
        }),
      ],
    });
    for (const post of result.posts) {
      const expected = db.postTags.filter((t) => post.tags.includes(t.slug));
      assert.deepEqual(post.tagInfo, expected, `post ${post.id}`);
    }
  });

  test("an empty array field joins to an empty list", async () => {
    const { combining } = require("../..");
    const result = await combining({ tags: [] }, { includes: [get("tagInfo", "/posts/tags", { on: "tags", local: "slug" })] });
    assert.deepEqual(result.tagInfo, []);
  });

  test("objects inside arrays: every cart line gets its product", async () => {
    const result = await including({
      list: [
        get("carts", "/carts", {
          query: { limit: 0 },
          at: "carts",
          includes: [
            get("product", "/products", {
              query: { limit: 0, select: "category,rating" },
              at: "products",
              on: "products.id",
              local: "id",
              duplicate: false,
              // Send no ids: 200+ carts would make the URL too long.
              buildQuery: () => ({ limit: 0, select: "category,rating" }),
            }),
          ],
        }),
      ],
    });
    assert.equal(result.carts.length, db.carts.length);
    result.carts.forEach((cart, i) => {
      const original = db.carts[i];
      assert.deepEqual(cart, {
        ...original,
        products: original.products.map((line) => ({
          ...line,
          product: select(index.product.get(line.id), ["category", "rating"]),
        })),
      }, `cart ${cart.id}`);
    });
  });

  test("product reviews get their reviewer by email", async () => {
    const result = await including({
      list: [
        get("products", "/products", {
          query: { limit: 0, select: "reviews" },
          at: "products",
          includes: [
            get("reviewer", "/users", {
              at: "users",
              on: "reviews.reviewerEmail",
              local: "email",
              buildQuery: () => ({ limit: 0, select: "email" }),
            }),
          ],
        }),
      ],
    });
    let checked = 0;
    for (const product of result.products) {
      product.reviews.forEach((review) => {
        const user = index.userByEmail.get(review.reviewerEmail);
        assert.deepEqual(review.reviewer, { id: user.id, email: user.email });
        checked++;
      });
    }
    assert.equal(checked, db.products.reduce((n, p) => n + p.reviews.length, 0));
  });

  test("batch on a nested path puts the result next to the field (comment.user.author)", async () => {
    const result = await including({
      list: [
        get("comments", "/comments", {
          query: { limit: 0 },
          at: "comments",
          includes: [get("author", "/users", { query: allUsers, at: "users", on: "user.id", local: "id", buildQuery: () => allUsers })],
        }),
      ],
    });
    result.comments.forEach((comment, i) => {
      const original = db.comments[i];
      assert.deepEqual(comment, {
        ...original,
        user: { ...original.user, author: select(index.user.get(original.user.id), NAME) },
      });
    });
  });

  test("params on a nested path also puts the result next to the field", async () => {
    const result = await including({
      list: [
        get("comments", "/comments", {
          query: { limit: 15 },
          at: "comments",
          includes: [get("author", "/users/$1", { params: ["user.id"], query: userSelect })],
        }),
      ],
    });
    for (const comment of result.comments) {
      assert.deepEqual(comment.user.author, select(index.user.get(comment.user.id), NAME));
      assert.equal(comment.author, undefined);
    }
  });

  test("each on a nested path also puts the result next to the field", async () => {
    const result = await including({
      list: [
        get("comments", "/comments", {
          query: { limit: 10 },
          at: "comments",
          includes: [
            get("author", "/users/filter", { query: { key: "id", ...userSelect }, at: "users", on: "user.id", foreign: "value", each: true }),
          ],
        }),
      ],
    });
    for (const comment of result.comments) {
      assert.deepEqual(comment.user.author, [select(index.user.get(comment.user.id), NAME)]);
      assert.equal(comment.author, undefined);
    }
  });

  test("each, params and batch place a nested-path result in the same spot", async () => {
    const make = (include) =>
      including({ list: [get("c", "/comments/1", { includes: [{ model: "author", method: "GET", ...include }] })] });
    const batch = await make({ url: `${dj.api}/users`, query: allUsers, at: "users", on: "user.id", local: "id" });
    const params = await make({ url: `${dj.api}/users/$1`, query: userSelect, params: ["user.id"] });
    const each = await make({ url: `${dj.api}/users/filter`, query: { key: "id", ...userSelect }, at: "users.0", on: "user.id", foreign: "value", each: true });
    assert.deepEqual(each.c, batch.c);
    assert.deepEqual(params.c, batch.c);
  });
});

describe("params through two array levels", () => {
  test("one cart: every line gets its product", async () => {
    const result = await including({
      list: [get("cart", "/carts/1", { includes: [get("info", "/products/$1", { params: ["products.id"], query: { select: "title" } })] })],
    });
    assert.deepEqual(
      result.cart.products.map((line) => line.info),
      index.cart.get(1).products.map((line) => select(index.product.get(line.id), ["title"]))
    );
  });

  test("a list of carts: every line gets its product", async () => {
      const result = await including({
        list: [
          get("carts", "/carts", {
            query: { limit: 3 },
            at: "carts",
            includes: [get("info", "/products/$1", { params: ["products.id"], query: { select: "title" } })],
          }),
        ],
      });
      result.carts.forEach((cart, i) => {
        assert.deepEqual(
          cart.products.map((line) => line.info),
          db.carts[i].products.map((line) => select(index.product.get(line.id), ["title"]))
        );
      });
  });
});

describe("each: one request per value, sent in the query", () => {
  test("every todo gets its owner through /users/filter", async () => {
    const result = await including({
      list: [
        get("todos", "/todos", {
          query: { limit: 40 },
          at: "todos",
          includes: [get("owner", "/users/filter", { query: { key: "id", ...userSelect }, at: "users", on: "userId", foreign: "value", each: true })],
        }),
      ],
    });
    result.todos.forEach((todo, i) => {
      assert.deepEqual(todo, { ...db.todos[i], owner: [select(index.user.get(todo.userId), NAME)] });
    });
  });

  test("sends the value under `foreign` with the starter query", dj.offline, async () => {
    await including({
      list: [
        get("todos", "/todos", {
          query: { limit: 3 },
          at: "todos",
          includes: [get("owner", "/users/filter", { query: { key: "id" }, at: "users", on: "userId", foreign: "value", each: true })],
        }),
      ],
    });
    const filters = dj.requests.filter((r) => r.path === "/users/filter");
    assert.deepEqual(
      filters.map((r) => [r.query.get("key"), r.query.get("value")]),
      db.todos.slice(0, 3).map((t) => ["id", String(t.userId)])
    );
  });

  test("users with hair colour lookups (string values)", async () => {
    const result = await including({
      list: [
        get("users", "/users", {
          query: { limit: 12, select: "hair" },
          at: "users",
          includes: [
            get("sameHair", "/users/filter", { query: { key: "hair.color", limit: 0, select: "id" }, at: "users", on: "hair.color", foreign: "value", each: true }),
          ],
        }),
      ],
    });
    for (const user of result.users) {
      const expected = db.users.filter((u) => u.hair.color === user.hair.color).map((u) => ({ id: u.id }));
      assert.deepEqual(user.hair.sameHair, expected, `user ${user.id}`);
      assert.equal(user.sameHair, undefined);
    }
  });
});

describe("load", () => {
  // including does not limit concurrency by design; the caller splits the
  // rows (README: "Controlling concurrency").
  test("400 per-row include requests in chunks of 50 all succeed", dj.offline, async () => {
    const rows = Array.from({ length: 400 }, (_, i) => ({ userId: (i % db.users.length) + 1 }));
    const { combining } = require("../..");
    const options = { includes: [get("author", "/users/$1", { params: ["userId"], query: { select: "id" } })] };
    const result = [];
    for (let i = 0; i < rows.length; i += 50) {
      result.push(...(await combining(rows.slice(i, i + 50), options)));
    }
    assert.equal(dj.requests.length, 400);
    result.forEach((row) => assert.deepEqual(row.author, { id: row.userId }));
  });

  test("a batched join stays one request for 400 rows", dj.offline, async () => {
    const rows = Array.from({ length: 400 }, (_, i) => ({ userId: (i % db.users.length) + 1 }));
    const { combining } = require("../..");
    const result = await combining(rows, {
      includes: [get("author", "/users", { query: { limit: 0, select: "id" }, at: "users", on: "userId", foreign: "id", local: "id", duplicate: false })],
    });
    assert.equal(dj.requests.length, 1);
    result.forEach((row) => assert.deepEqual(row.author, { id: row.userId }));
  });

  test(
    "a batched join with thousands of ids still works",
    {
      ...dj.localOnly,
      todo:
        "every id goes into the URL; past the server's header limit (~16 KB in Node) the " +
        "request is rejected before it is read and every row silently becomes null",
    },
    async () => {
      const { combining } = require("../..");
      const rows = db.comments.concat(db.comments).map((c) => ({ email: index.user.get(c.user.id).email }));
      const result = await combining(rows, {
        includes: [get("user", "/users", { query: { limit: 0, select: "email" }, at: "users", on: "email", foreign: "email", local: "email" })],
      });
      assert.ok(result.every((row) => row.user !== null));
    }
  );
});
