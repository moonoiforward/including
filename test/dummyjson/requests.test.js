// How requests are built: query strings, headers, bodies, methods,
// build* hooks, sessions and URL replaces.
const assert = require("node:assert/strict");
const { test, describe } = require("node:test");
const { including, combining } = require("../..");
const { useDummyJson } = require("../helpers/dummyjson-server");
const { db, index, select } = require("../helpers/dummyjson-data");

const dj = useDummyJson();
const get = (model, route, extra = {}) => ({ model, method: "GET", url: dj.api + route, ...extra });
const sent = (predicate) => dj.requests.filter(predicate);

describe("query strings", () => {
  test("values are percent-encoded and decode back exactly", dj.offline, async () => {
    const values = { q: "ไทย a&b=c", plus: "1+1", slash: "a/b?c#d", emoji: "😀", empty: "" };
    await including({ list: [get("x", "/test", { query: values })] });
    const { query } = dj.requests[0];
    for (const [key, value] of Object.entries(values)) assert.equal(query.get(key), value, key);
  });

  test("arrays use key[] and nested objects use brackets", dj.offline, async () => {
    await including({ list: [get("x", "/test", { query: { id: [1, 2, 3], page: { size: 20, index: 0 }, f: { tags: ["a", "b"] } } })] });
    assert.equal(
      decodeURIComponent(dj.requests[0].search),
      "?id[]=1&id[]=2&id[]=3&page[size]=20&page[index]=0&f[tags][]=a&f[tags][]=b"
    );
  });

  test("null and undefined are left out; 0, false and '' are kept", dj.offline, async () => {
    await including({ list: [get("x", "/test", { query: { a: null, b: undefined, c: 0, d: false, e: "" } })] });
    assert.equal(dj.requests[0].search, "?c=0&d=false&e=");
  });

  test("query is appended to a URL that already has one", async () => {
    const result = await including({ list: [get("x", "/users?select=age", { query: { limit: 2, skip: 3 }, at: "users" })] });
    assert.deepEqual(result.x, db.users.slice(3, 5).map((u) => select(u, ["age"])));
  });

  test("query goes before a #fragment", dj.offline, async () => {
    await including({ list: [get("x", "/test?a=1#frag", { query: { b: 2 } })] });
    assert.equal(dj.requests[0].search, "?a=1&b=2");
  });

  test("the same config can be reused without leaking generated ids", dj.offline, async () => {
    const config = {
      list: [
        get("posts", "/posts", {
          query: { limit: 2, select: "userId" },
          at: "posts",
          includes: [get("author", "/users", { query: { limit: 0, select: "id" }, at: "users", on: "userId", foreign: "id", local: "id" })],
        }),
      ],
    };
    const before = JSON.stringify(config);
    await including(config);
    await including(config);
    assert.equal(JSON.stringify(config), before);
    const userCalls = sent((r) => r.path === "/users");
    assert.equal(userCalls.length, 2);
    assert.deepEqual(userCalls[0].query.getAll("id[]"), userCalls[1].query.getAll("id[]"));
  });
});

describe("headers", () => {
  test("call headers go everywhere; entry headers override them for that entry", dj.offline, async () => {
    await including({
      headers: { "x-app": "app", "x-shared": "call" },
      list: [
        get("post", "/posts/1", {
          headers: { "x-shared": "entry", "x-entry": "1" },
          includes: [get("author", "/users/$1", { params: ["userId"], headers: { "x-include": "yes" } })],
        }),
      ],
    });
    const [post, author] = dj.requests;
    assert.equal(post.headers["x-app"], "app");
    assert.equal(post.headers["x-shared"], "entry");
    assert.equal(post.headers["x-entry"], "1");
    assert.equal(author.headers["x-app"], "app");
    assert.equal(author.headers["x-shared"], "call");
    assert.equal(author.headers["x-entry"], undefined);
    assert.equal(author.headers["x-include"], "yes");
  });

  test("buildHeaders replaces the merged headers and sees the parent data (batched include)", dj.offline, async () => {
    const seen = [];
    await including({
      headers: { "x-app": "app" },
      list: [
        get("post", "/posts/2", {
          includes: [
            get("author", "/users", {
              query: { limit: 0, select: "id" },
              at: "users",
              on: "userId",
              local: "id",
              buildHeaders: (post) => {
                seen.push(post);
                return { "x-post": String(post.id) };
              },
            }),
          ],
        }),
      ],
    });
    assert.deepEqual(seen, [index.post.get(2)]);
    const author = dj.requests[1];
    assert.equal(author.headers["x-post"], "2");
    assert.equal(author.headers["x-app"], undefined);
  });

  test("a JSON body gets content-type application/json unless one is set", dj.offline, async () => {
    await including({
      list: [
        { model: "a", method: "POST", url: `${dj.api}/posts/add`, body: { title: "t", userId: 1 } },
        { model: "b", method: "POST", url: `${dj.api}/posts/add`, body: { title: "t", userId: 1 }, headers: { "Content-Type": "application/vnd.test+json" } },
      ],
    });
    const types = dj.requests.map((r) => r.headers["content-type"]).sort();
    assert.deepEqual(types, ["application/json", "application/vnd.test+json"]);
  });
});

describe("methods and bodies", () => {
  test("POST /posts/add, then include the author of the new post", async () => {
    const result = await including({
      list: [
        {
          model: "created",
          method: "POST",
          url: `${dj.api}/posts/add`,
          body: { title: "Hello", body: "World", userId: 12 },
          includes: [get("author", "/users/$1", { params: ["userId"], query: { select: "firstName" } })],
        },
      ],
    });
    assert.deepEqual(result.created, {
      id: db.posts.length + 1,
      title: "Hello",
      body: "World",
      userId: 12,
      author: select(index.user.get(12), ["firstName"]),
    });
  });

  test("POST /carts/add, then join every line to its product", async () => {
    const lines = [{ id: 1, quantity: 2 }, { id: 50, quantity: 1 }, { id: 144, quantity: 3 }];
    const result = await including({
      list: [
        {
          model: "cart",
          method: "POST",
          url: `${dj.api}/carts/add`,
          body: { userId: 3, products: lines },
          includes: [get("info", "/products/$1", { params: ["products.id"], query: { select: "brand,stock" } })],
        },
      ],
    });
    assert.equal(result.cart.userId, 3);
    assert.equal(result.cart.totalQuantity, 6);
    assert.deepEqual(
      result.cart.products.map((p) => [p.id, p.quantity, p.info]),
      lines.map((l) => [l.id, l.quantity, select(index.product.get(l.id), ["brand", "stock"])])
    );
  });

  for (const method of ["PUT", "PATCH"]) {
    test(`${method} returns the merged item`, async () => {
      const result = await including({
        list: [{ model: "post", method, url: `${dj.api}/posts/9`, body: { title: "Edited" } }],
      });
      assert.equal(result.post.id, 9);
      assert.equal(result.post.title, "Edited");
      assert.equal(result.post.userId, index.post.get(9).userId);
    });
  }

  test("DELETE returns the deleted item, and includes still run", async () => {
    const result = await including({
      list: [
        {
          model: "deleted",
          method: "DELETE",
          url: `${dj.api}/todos/11`,
          includes: [get("owner", "/users/$1", { params: ["userId"], query: { select: "id" } })],
        },
      ],
    });
    assert.equal(result.deleted.isDeleted, true);
    assert.equal(result.deleted.todo, index.todo.get(11).todo);
    assert.deepEqual(result.deleted.owner, { id: index.todo.get(11).userId });
  });

  test("a POST include sends the join values in the body", dj.offline, async () => {
    const result = await including({
      list: [
        get("users", "/users", {
          query: { limit: 3, select: "id" },
          at: "users",
          includes: [
            {
              model: "draft",
              method: "POST",
              url: `${dj.api}/posts/add`,
              body: { title: "Draft" },
              on: "id",
              foreign: "userId",
              each: true,
            },
          ],
        }),
      ],
    });
    const posts = sent((r) => r.path === "/posts/add");
    assert.deepEqual(posts.map((r) => r.body), [1, 2, 3].map((id) => ({ title: "Draft", userId: id })));
    assert.deepEqual(posts.map((r) => r.search), ["", "", ""]);
    assert.deepEqual(
      result.users.map((u) => u.draft),
      [1, 2, 3].map((id) => ({ id: db.posts.length + 1, title: "Draft", userId: id }))
    );
  });

  test("buildBody replaces the include body (batched include)", dj.offline, async () => {
    await including({
      list: [
        get("post", "/posts/1", {
          includes: [
            {
              model: "copy",
              method: "POST",
              url: `${dj.api}/posts/add`,
              on: "id",
              foreign: "sourceId",
              buildBody: (post) => ({ title: `Copy of ${post.title}`, userId: post.userId }),
            },
          ],
        }),
      ],
    });
    const post = index.post.get(1);
    assert.deepEqual(dj.requests[1].body, { title: `Copy of ${post.title}`, userId: post.userId });
  });

  for (const [kind, join] of [
    ["params", { url: "/users/$1", params: ["userId"] }],
    ["each", { url: "/users/filter", on: "userId", foreign: "value", each: true }],
  ]) {
    test(`build hooks apply to ${kind} includes`, dj.offline, async () => {
        await including({
          list: [
            get("post", "/posts/1", {
              includes: [
                {
                  model: "author",
                  method: "GET",
                  ...join,
                  url: dj.api + join.url,
                  buildQuery: () => ({ key: "id", select: "id" }),
                  buildHeaders: () => ({ "x-built": "yes" }),
                },
              ],
            }),
          ],
        });
        const request = dj.requests[1];
        assert.equal(request.query.get("select"), "id");
        assert.equal(request.headers["x-built"], "yes");
    });
  }

  test("buildQuery receives the parent data and replaces the query", dj.offline, async () => {
    const seen = [];
    await including({
      list: [
        get("posts", "/posts", {
          query: { limit: 4, select: "userId" },
          at: "posts",
          includes: [
            get("authors", "/users", {
              query: { ignored: "yes" },
              at: "users",
              on: "userId",
              local: "id",
              buildQuery: (posts) => {
                seen.push(posts);
                return { limit: 0, select: "id", count: posts.length };
              },
            }),
          ],
        }),
      ],
    });
    assert.deepEqual(seen, [db.posts.slice(0, 4).map((p) => ({ id: p.id, userId: p.userId }))]);
    assert.equal(dj.requests[1].search, "?limit=0&select=id&count=4");
  });
});

describe("sessions", () => {
  test("a saved field fills $name in an include query", dj.offline, async () => {
    const user = index.user.get(15);
    const result = await including({
      list: [
        get("user", `/users/${user.id}`, {
          query: { select: "username" },
          sessions: { username: "who" },
          includes: [
            get("again", "/users/filter", {
              query: { key: "username", value: "$who", select: "id" },
              at: "users",
              on: "id",
              foreign: "ignored",
              each: true,
            }),
          ],
        }),
      ],
    });
    assert.equal(dj.requests[1].query.get("value"), user.username);
    assert.deepEqual(result.user.again, [{ id: user.id }]);
  });

  test("a saved field fills $name in an include body", dj.offline, async () => {
    await including({
      list: [
        get("user", "/users/21", {
          sessions: { id: "author" },
          includes: [{ model: "draft", method: "POST", url: `${dj.api}/posts/add`, params: ["id"], body: { title: "x", userId: "$author" } }],
        }),
      ],
    });
    assert.deepEqual(dj.requests[1].body, { title: "x", userId: 21 });
  });

  test("concurrent calls keep their own session values", dj.offline, async () => {
    const ids = [3, 30, 60, 90, 120, 150, 180, 200];
    await Promise.all(
      ids.map((id) =>
        including({
          headers: { "x-call": String(id) },
          list: [
            get("user", `/users/${id}`, {
              query: { delay: (id * 7) % 40 },
              sessions: { username: "who" },
              includes: [get("echo", "/users/filter", { query: { key: "username", value: "$who" }, on: "id", foreign: "x", each: true })],
            }),
          ],
        })
      )
    );
    for (const id of ids) {
      const filter = sent((r) => r.path === "/users/filter" && r.headers["x-call"] === String(id));
      assert.equal(filter.length, 1);
      assert.equal(filter[0].query.get("value"), index.user.get(id).username);
    }
  });
});

describe("replaces", () => {
  test("placeholders in every URL", async () => {
    const result = await including({
      replaces: { "{api}": dj.api, "{v}": "users" },
      list: [
        {
          model: "post",
          method: "GET",
          url: "{api}/posts/8",
          includes: [{ model: "author", method: "GET", url: "{api}/{v}/$1", params: ["userId"], query: { select: "id" } }],
        },
      ],
    });
    assert.deepEqual(result.post.author, { id: index.post.get(8).userId });
  });

  test("combining accepts replaces, headers and timeout", dj.offline, async () => {
    const result = await combining(
      { userId: 4 },
      {
        replaces: { "{api}": dj.api },
        headers: { "x-from": "combining" },
        timeout: 2000,
        includes: [{ model: "author", method: "GET", url: "{api}/users/$1", params: ["userId"], query: { select: "id" } }],
      }
    );
    assert.deepEqual(result, { userId: 4, author: { id: 4 } });
    assert.equal(dj.requests[0].headers["x-from"], "combining");
  });
});

describe("callbacks on includes", () => {
  test("onSuccess sees the final URL and query of each request", async () => {
    const seen = [];
    await including({
      list: [
        get("posts", "/posts", {
          query: { limit: 3, select: "userId" },
          at: "posts",
          includes: [get("author", "/users/$1", { params: ["userId"], query: { select: "id" }, onSuccess: (err, req, data) => seen.push([req.url, req.query, data]) })],
        }),
      ],
    });
    const expected = db.posts.slice(0, 3).map((p) => [`${dj.api}/users/${p.userId}`, { select: "id" }, { id: p.userId }]);
    assert.deepEqual(seen.sort(), expected.sort());
  });
});
