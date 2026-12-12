// DummyJSON's search, catalog and lookup routes as the source of a join:
// /<name>/search?q=, /products/categories, /products/category/:slug,
// /recipes/tags, /recipes/tag/:tag, /recipes/meal-type/:type, and sorted
// lists. Expected values come from the fixtures in test/fixtures/dummyjson.
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { including, combining } = require("../..");
const { useDummyJson } = require("../helpers/dummyjson-server");
const { db, index, select, pick } = require("../helpers/dummyjson-data");

const dj = useDummyJson();
const get = (model, path, extra = {}) => ({ model, method: "GET", url: dj.api + path, ...extra });
const ids = (rows) => rows.map((row) => ({ id: row.id }));
const contains = (value, q) => String(value ?? "").toLowerCase().includes(q.toLowerCase());

// The fields the real API searches, checked against it for these queries.
const searchUsers = (q) => db.users.filter((u) => ["firstName", "lastName", "username", "email"].some((f) => contains(u[f], q)));
const searchProducts = (q) => db.products.filter((p) => contains(p.title, q) || contains(p.description, q));
const searchRecipes = (q) => db.recipes.filter((r) => contains(r.name, q));

const recipeTags = [];
for (const recipe of db.recipes) for (const tag of recipe.tags) if (!recipeTags.includes(tag)) recipeTags.push(tag);
const mealTypes = [];
for (const recipe of db.recipes) for (const type of recipe.mealType) if (!mealTypes.includes(type)) mealTypes.push(type);

describe("search users, then join each one's carts", () => {
  for (const q of ["John", "Smith", "ann", "wil", "em"]) {
    test(`/users/search?q=${q}`, async () => {
      const result = await including({
        list: [
          get("users", "/users/search", {
            query: { q, limit: 0, select: "firstName,lastName" },
            at: "users",
            includes: [get("carts", "/carts/user/$1", { params: ["id"], at: "carts", query: { select: "total" } })],
          }),
        ],
      });
      const expected = searchUsers(q).map((u) => ({
        ...select(u, ["firstName", "lastName"]),
        carts: (index.cartsByUser.get(u.id) ?? []).map((c) => ({ id: c.id, total: c.total })),
      }));
      assert.ok(expected.length > 0, "the query should match someone");
      assert.deepEqual(result.users, expected);
    });
  }

  test("a search with no match gives an empty list and sends no include request", async () => {
    const result = await including({
      list: [get("users", "/users/search", { query: { q: "xyzzy-nobody" }, at: "users", includes: [get("carts", "/carts/user/$1", { params: ["id"] })] })],
    });
    assert.deepEqual(result.users, []);
    assert.equal(dj.requests.length, 1);
  });
});

describe("search products, sorted and paged, with category details", () => {
  test("search phone, sort by price desc, skip 2, take 5", async () => {
    const result = await including({
      list: [get("page", "/products/search", { query: { q: "phone", sortBy: "price", order: "desc", skip: 2, limit: 5, select: "title,price" } })],
    });
    const all = searchProducts("phone").sort((a, b) => b.price - a.price);
    assert.deepEqual(result.page, {
      products: all.slice(2, 7).map((p) => select(p, ["title", "price"])),
      total: all.length,
      skip: 2,
      limit: 5,
    });
  });

  for (const q of ["apple", "laptop", "watch", "chair"]) {
    test(`/products/search?q=${q}: each product gets its category from /products/categories`, async () => {
      const result = await including({
        list: [
          get("products", "/products/search", {
            query: { q, limit: 0, select: "title,category" },
            at: "products",
            includes: [get("category", "/products/categories", { on: "category", foreign: "slug", local: "slug", duplicate: false })],
          }),
        ],
      });
      const bySlug = new Map(db.productCategories.map((c) => [c.slug, c]));
      assert.deepEqual(
        result.products,
        searchProducts(q).map((p) => ({ ...select(p, ["title", "category"]), category: bySlug.get(p.category) }))
      );
      assert.equal(dj.requests.filter((r) => r.path === "/products/categories").length, 1);
    });
  }
});

describe("product categories with their products", () => {
  test("every category from /products/categories gets its product ids", async () => {
    const result = await including({
      list: [
        get("categories", "/products/categories", {
          selects: ["slug", "products"],
          includes: [get("products", "/products/category/$1", { params: ["slug"], query: { limit: 0, select: "id" }, at: "products" })],
        }),
      ],
    });
    assert.deepEqual(
      result.categories,
      db.productCategories.map((c) => ({ slug: c.slug, products: ids(db.products.filter((p) => p.category === c.slug)) }))
    );
  });

  test("the category list and the categories route agree", async () => {
    const result = await including({ list: [get("slugs", "/products/category-list"), get("categories", "/products/categories")] });
    assert.deepEqual(result.slugs, result.categories.map((c) => c.slug));
  });
});

describe("recipes: search, tags and meal types", () => {
  for (const q of ["chicken", "pizza", "salad", "soup"]) {
    test(`/recipes/search?q=${q}: each recipe gets its author`, async () => {
      const result = await including({
        list: [
          get("recipes", "/recipes/search", {
            query: { q, select: "name,userId" },
            at: "recipes",
            includes: [get("author", "/users/$1", { params: ["userId"], query: { select: "firstName,lastName" } })],
          }),
        ],
      });
      assert.deepEqual(
        result.recipes,
        searchRecipes(q).map((r) => ({ ...select(r, ["name", "userId"]), author: select(index.user.get(r.userId), ["firstName", "lastName"]) }))
      );
    });
  }

  test("/recipes/tags lists every tag in first-seen order", async () => {
    const result = await including({ list: [get("tags", "/recipes/tags")] });
    assert.deepEqual(result.tags, recipeTags);
  });

  // Every tag offline; a spread of them against the real API.
  const tags = dj.live ? recipeTags.filter((_, i) => i % 8 === 0) : recipeTags;
  test(`${tags.length} tags, each joined to its recipes through /recipes/tag/$1`, async () => {
    const result = await combining(tags.map((tag) => ({ tag })), {
      includes: [get("recipes", "/recipes/tag/$1", { params: ["tag"], at: "recipes", query: { select: "name" } })],
    });
    for (const row of result) {
      assert.deepEqual(
        row.recipes,
        db.recipes.filter((r) => r.tags.includes(row.tag)).map((r) => select(r, ["name"])),
        `tag ${row.tag}`
      );
    }
  });

  test(`all ${mealTypes.length} meal types, including names with spaces`, async () => {
    const result = await combining(mealTypes.map((type) => ({ type })), {
      includes: [get("recipes", "/recipes/meal-type/$1", { params: ["type"], at: "recipes", query: { select: "id" } })],
    });
    for (const row of result) {
      assert.deepEqual(row.recipes, ids(db.recipes.filter((r) => r.mealType.includes(row.type))), `meal type ${row.type}`);
    }
  });
});

describe("sorted lists as the parent of a join", () => {
  test("the five oldest users, each with their most viewed post", async () => {
    const result = await including({
      list: [
        get("users", "/users", {
          query: { sortBy: "age", order: "desc", limit: 5, select: "firstName,age" },
          at: "users",
          includes: [
            get("topPost", "/posts/user/$1", {
              params: ["id"],
              query: { sortBy: "views", order: "desc", limit: 1, select: "title,views" },
              at: "posts.0",
            }),
          ],
        }),
      ],
    });
    const oldest = [...db.users].sort((a, b) => b.age - a.age).slice(0, 5);
    assert.deepEqual(
      result.users,
      oldest.map((u) => {
        const top = [...(index.postsByUser?.get(u.id) ?? db.posts.filter((p) => p.userId === u.id))].sort((a, b) => b.views - a.views)[0];
        return { ...select(u, ["firstName", "age"]), topPost: top ? select(top, ["title", "views"]) : null };
      })
    );
  });

  test("the cheapest product of each of three categories, side by side", async () => {
    const slugs = db.productCategories.slice(0, 3).map((c) => c.slug);
    const result = await including({
      list: slugs.map((slug) =>
        get(slug, `/products/category/${slug}`, { query: { sortBy: "price", order: "asc", limit: 1, select: "title,price" }, at: "products.0" })
      ),
    });
    for (const slug of slugs) {
      const cheapest = db.products.filter((p) => p.category === slug).sort((a, b) => a.price - b.price)[0];
      assert.deepEqual(result[slug], select(cheapest, ["title", "price"]), slug);
    }
  });

  test("pick keeps only what the page needs from a sorted search", async () => {
    const result = await including({
      list: [get("top", "/products/search", { query: { q: "apple", sortBy: "rating", order: "desc", limit: 3 }, at: "products", selects: ["title", "rating"] })],
    });
    const expected = searchProducts("apple").sort((a, b) => b.rating - a.rating).slice(0, 3).map((p) => pick(p, ["title", "rating"]));
    assert.deepEqual(result.top, expected);
  });
});
