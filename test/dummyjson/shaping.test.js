// selects, excludes, at, frame and whole.
const assert = require("node:assert/strict");
const { test, describe } = require("node:test");
const { including, combining } = require("../..");
const { useDummyJson } = require("../helpers/dummyjson-server");
const { db, index, pick, omit } = require("../helpers/dummyjson-data");

const dj = useDummyJson();
const get = (model, route, extra = {}) => ({ model, method: "GET", url: dj.api + route, ...extra });

describe("selects", () => {
  const fieldSets = [
    ["firstName"],
    ["firstName", "lastName", "age"],
    ["email", "phone", "username"],
    ["hair", "eyeColor"],
    ["address", "company"],
    ["bank", "crypto", "role"],
  ];
  for (const fields of fieldSets) {
    test(`top-level fields ${fields.join(", ")} on every user`, async () => {
      const result = await including({ list: [get("users", "/users", { query: { limit: 0 }, at: "users", selects: fields })] });
      assert.deepEqual(result.users, db.users.map((u) => pick(u, fields)));
    });
  }

  test("nested paths keep only those leaves", async () => {
    const result = await including({
      list: [get("user", "/users/7", { selects: ["address.city", "address.coordinates.lat", "company.name"] })],
    });
    const u = index.user.get(7);
    assert.deepEqual(result.user, {
      address: { city: u.address.city, coordinates: { lat: u.address.coordinates.lat } },
      company: { name: u.company.name },
    });
  });

  test("paths through arrays apply to every element (product reviews)", async () => {
    const result = await including({
      list: [get("products", "/products", { query: { limit: 0 }, at: "products", selects: ["id", "reviews.rating", "reviews.reviewerEmail"] })],
    });
    assert.deepEqual(
      result.products,
      db.products.map((p) => ({
        id: p.id,
        reviews: p.reviews.map((r) => ({ rating: r.rating, reviewerEmail: r.reviewerEmail })),
      }))
    );
  });

  test("scalar arrays are kept whole", async () => {
    const result = await including({ list: [get("recipes", "/recipes", { query: { limit: 0 }, at: "recipes", selects: ["ingredients", "mealType"] })] });
    assert.deepEqual(result.recipes, db.recipes.map((r) => pick(r, ["ingredients", "mealType"])));
  });

  test("a field name is not a prefix match", async () => {
    const shaped = await including({
      list: [get("p", "/posts/1", { selects: ["title"] })],
    });
    assert.deepEqual(shaped.p, { title: index.post.get(1).title });
    const noPrefix = await including({ list: [get("u", "/users/1", { selects: ["addr", "age"] })] });
    assert.deepEqual(noPrefix.u, { age: index.user.get(1).age });
  });

  test("selects run after includes, so include names must be listed", async () => {
    const withName = await including({
      list: [
        get("post", "/posts/3", {
          selects: ["title", "author"],
          includes: [get("author", "/users/$1", { params: ["userId"], selects: ["firstName"] })],
        }),
      ],
    });
    const post = index.post.get(3);
    assert.deepEqual(withName.post, { title: post.title, author: { firstName: index.user.get(post.userId).firstName } });

    const without = await including({
      list: [get("post", "/posts/3", { selects: ["title"], includes: [get("author", "/users/$1", { params: ["userId"] })] })],
    });
    assert.deepEqual(without.post, { title: post.title });
  });

  test("selecting a nested include path", async () => {
    const result = await including({
      list: [
        get("post", "/posts/4", {
          selects: ["id", "author.firstName", "author.address.city"],
          includes: [get("author", "/users/$1", { params: ["userId"] })],
        }),
      ],
    });
    const user = index.user.get(index.post.get(4).userId);
    assert.deepEqual(result.post, { id: 4, author: { firstName: user.firstName, address: { city: user.address.city } } });
  });

  test("selects on a batched include shape every joined row", async () => {
    const result = await including({
      list: [
        get("todos", "/todos", {
          query: { limit: 50 },
          at: "todos",
          includes: [
            get("owner", "/users", {
              at: "users",
              on: "userId",
              local: "id",
              buildQuery: () => ({ limit: 0 }),
              selects: ["id", "username", "address.state"],
            }),
          ],
        }),
      ],
    });
    for (const todo of result.todos) {
      const u = index.user.get(todo.userId);
      assert.deepEqual(todo.owner, { id: u.id, username: u.username, address: { state: u.address.state } });
    }
  });

  test("selects on a batched include can drop the `local` field", async () => {
      const result = await including({
        list: [
          get("todos", "/todos", {
            query: { limit: 5 },
            at: "todos",
            includes: [get("owner", "/users", { at: "users", on: "userId", local: "id", buildQuery: () => ({ limit: 0 }), selects: ["username"] })],
          }),
        ],
      });
      for (const todo of result.todos) {
        assert.deepEqual(todo.owner, { username: index.user.get(todo.userId).username });
      }
  });

  test("selecting a field no row has keeps one empty object per row", async () => {
      const result = await including({ list: [get("todos", "/todos", { query: { limit: 3 }, at: "todos", selects: ["nope"] })] });
      assert.deepEqual(result.todos, [{}, {}, {}]);
  });
});

describe("excludes", () => {
  const sets = [["password"], ["password", "ssn", "bank", "crypto"], ["address", "company", "hair"], ["id"]];
  for (const fields of sets) {
    test(`drop ${fields.join(", ")} from every user`, async () => {
      const result = await including({ list: [get("users", "/users", { query: { limit: 0 }, at: "users", excludes: fields })] });
      assert.deepEqual(result.users, db.users.map((u) => omit(u, fields)));
    });
  }

  test("nested and array paths", async () => {
    const result = await including({
      list: [get("products", "/products", { query: { limit: 20 }, at: "products", excludes: ["reviews.reviewerEmail", "meta", "dimensions.depth"] })],
    });
    assert.deepEqual(
      result.products,
      db.products.slice(0, 20).map((p) => {
        const out = omit(p, ["meta"]);
        out.reviews = p.reviews.map((r) => omit(r, ["reviewerEmail"]));
        out.dimensions = omit(p.dimensions, ["depth"]);
        return out;
      })
    );
  });

  test("excluding an include removes it", async () => {
    const result = await including({
      list: [get("post", "/posts/5", { excludes: ["author", "body"], includes: [get("author", "/users/$1", { params: ["userId"] })] })],
    });
    assert.deepEqual(result.post, omit(index.post.get(5), ["body"]));
  });

  test("excludes on an include", async () => {
    const result = await including({
      list: [get("post", "/posts/5", { includes: [get("author", "/users/$1", { params: ["userId"], excludes: ["address", "bank", "company", "crypto"] })] })],
    });
    const post = index.post.get(5);
    assert.deepEqual(result.post, { ...post, author: omit(index.user.get(post.userId), ["address", "bank", "company", "crypto"]) });
  });
});

describe("at, frame and whole", () => {
  test("frame wraps an object response, then `at` reads through it", async () => {
    const result = await including({ list: [get("x", "/users", { query: { limit: 2, select: "id" }, frame: "body", at: "body.users" })] });
    assert.deepEqual(result.x, [{ id: 1 }, { id: 2 }]);
  });

  test("frame on an include", async () => {
    const result = await including({
      list: [get("post", "/posts/6", { includes: [get("author", "/users/$1", { params: ["userId"], query: { select: "id" }, frame: "user" })] })],
    });
    assert.deepEqual(result.post.author, { user: { id: index.post.get(6).userId } });
  });

  test("whole ignores `at` on an include", async () => {
    const result = await including({
      list: [
        get("user", "/users/2", {
          query: { select: "id" },
          includes: [get("posts", "/users/$1/posts", { params: ["id"], at: "posts", whole: true, query: { select: "id" } })],
        }),
      ],
    });
    const posts = index.postsByUser.get(2);
    assert.deepEqual(result.user.posts, {
      posts: posts.map((p) => ({ id: p.id })),
      total: posts.length,
      skip: 0,
      limit: posts.length,
    });
  });

  test("`at` an array index", async () => {
    const result = await including({ list: [get("third", "/products", { query: { limit: 5 }, at: "products.2" })] });
    assert.deepEqual(result.third, db.products[2]);
  });

  test("`at` then selects then includes on a deep object", async () => {
    const result = await including({
      list: [
        get("company", "/users/9", {
          at: "company",
          selects: ["name", "address.city", "owner"],
          includes: [],
        }),
      ],
    });
    const company = index.user.get(9).company;
    assert.deepEqual(result.company, { name: company.name, address: { city: company.address.city } });
  });
});

describe("data integrity through includes", () => {
  test("values of every type survive (numbers, booleans, null, nested arrays)", async () => {
    const data = { n: 0, f: false, s: "", z: null, deep: { list: [[1, 2], [3]], empty: [], obj: {} } };
    const result = await combining(data, { includes: [] });
    assert.deepEqual(result, data);
  });

  test("the input object is not mutated", async () => {
    const data = structuredClone(index.post.get(1));
    const before = JSON.stringify(data);
    await combining(data, { includes: [get("author", "/users/$1", { params: ["userId"] })] });
    assert.equal(JSON.stringify(data), before);
  });

  test("objects with numeric keys stay objects", async () => {
      const data = { ratings: { 5: 10, 4: 3 } };
      assert.deepEqual(await combining(data, { includes: [] }), data);
  });

  test("keys that contain dots stay flat", async () => {
      const data = { "a.b": 1 };
      assert.deepEqual(await combining(data, { includes: [] }), data);
  });

  test("all products keep every field through an include", async () => {
    const result = await including({
      list: [
        get("products", "/products", {
          query: { limit: 0 },
          at: "products",
          includes: [get("categoryInfo", "/products/categories", { on: "category", local: "slug" })],
        }),
      ],
    });
    result.products.forEach((product, i) => {
      const original = db.products[i];
      assert.deepEqual(product, {
        ...original,
        categoryInfo: db.productCategories.find((c) => c.slug === original.category),
      });
    });
  });
});
