// One realistic multi-join query per entity, generated from the dataset and
// checked against the same join computed directly from the fixtures.
// Offline every entity is covered; with DUMMYJSON_ONLINE=1 (the real API) a
// sample of each is.
const assert = require("node:assert/strict");
const { test, describe } = require("node:test");
const { including } = require("../..");
const { useDummyJson } = require("../helpers/dummyjson-server");
const { db, index, select, pick, sampleIds } = require("../helpers/dummyjson-data");

const dj = useDummyJson();
const get = (model, route, extra = {}) => ({ model, method: "GET", url: dj.api + route, ...extra });
const ids = (rows) => sampleIds(rows, { live: dj.live });

describe("user profile: posts, todos, carts and users of the same age", () => {
  for (const id of ids(db.users)) {
    test(`user ${id}`, async () => {
      const result = await including({
        list: [
          get("user", `/users/${id}`, {
            selects: ["id", "firstName", "lastName", "age", "address.city", "company.title", "posts", "todos", "carts", "sameAge"],
            includes: [
              get("posts", "/users/$1/posts", { params: ["id"], at: "posts", query: { limit: 0, select: "title,tags" } }),
              get("todos", "/users/$1/todos", { params: ["id"], at: "todos", query: { limit: 0 }, excludes: ["userId"] }),
              get("carts", "/carts/user/$1", { params: ["id"], at: "carts", selects: ["id", "total", "totalQuantity"] }),
              get("sameAge", "/users/filter", { query: { key: "age", limit: 0, select: "id" }, at: "users", on: "age", foreign: "value", each: true }),
            ],
          }),
        ],
      });
      const user = index.user.get(id);
      assert.deepEqual(result.user, {
        id,
        firstName: user.firstName,
        lastName: user.lastName,
        age: user.age,
        address: { city: user.address.city },
        company: { title: user.company.title },
        posts: (index.postsByUser.get(id) ?? []).map((p) => select(p, ["title", "tags"])),
        todos: (index.todosByUser.get(id) ?? []).map((t) => ({ id: t.id, todo: t.todo, completed: t.completed })),
        carts: (index.cartsByUser.get(id) ?? []).map((c) => pick(c, ["id", "total", "totalQuantity"])),
        sameAge: db.users.filter((u) => u.age === user.age).map((u) => ({ id: u.id })),
      });
    });
  }
});

describe("post page: author, comments with commenters, tag details", () => {
  for (const id of ids(db.posts)) {
    test(`post ${id}`, async () => {
      const result = await including({
        list: [
          get("post", `/posts/${id}`, {
            includes: [
              get("author", "/users/$1", { params: ["userId"], query: { select: "firstName,lastName,image" } }),
              get("comments", "/comments/post/$1", {
                params: ["id"],
                at: "comments",
                query: { limit: 0 },
                includes: [
                  get("profile", "/users", {
                    at: "users",
                    on: "user.id",
                    local: "id",
                    duplicate: false,
                    buildQuery: () => ({ limit: 0, select: "age,gender" }),
                  }),
                ],
              }),
              get("tagInfo", "/posts/tags", { on: "tags", local: "slug", selects: ["slug", "name"] }),
            ],
          }),
        ],
      });
      const post = index.post.get(id);
      assert.deepEqual(result.post, {
        ...post,
        author: select(index.user.get(post.userId), ["firstName", "lastName", "image"]),
        comments: (index.commentsByPost.get(id) ?? []).map((c) => ({
          ...c,
          user: { ...c.user, profile: select(index.user.get(c.user.id), ["age", "gender"]) },
        })),
        tagInfo: db.postTags.filter((t) => post.tags.includes(t.slug)).map((t) => pick(t, ["slug", "name"])),
      });
    });
  }
});

describe("cart: owner and full product details per line", () => {
  for (const id of ids(db.carts)) {
    test(`cart ${id}`, async () => {
      const result = await including({
        list: [
          get("cart", `/carts/${id}`, {
            excludes: ["products.thumbnail"],
            includes: [
              get("owner", "/users/$1", { params: ["userId"], query: { select: "email,address" }, selects: ["email", "address.country"] }),
              get("detail", "/products", {
                at: "products",
                on: "products.id",
                local: "id",
                buildQuery: () => ({ limit: 0 }),
                // `id` must stay: selects run before the join matches on `local`.
                selects: ["id", "category", "brand", "stock", "rating", "dimensions.width"],
              }),
            ],
          }),
        ],
      });
      const cart = index.cart.get(id);
      const owner = index.user.get(cart.userId);
      assert.deepEqual(result.cart, {
        ...cart,
        products: cart.products.map(({ thumbnail, ...line }) => {
          const product = index.product.get(line.id);
          const detail = pick(product, ["id", "category", "brand", "stock", "rating"]);
          detail.dimensions = { width: product.dimensions.width };
          return { ...line, detail };
        }),
        owner: { email: owner.email, address: { country: owner.address.country } },
      });
    });
  }
});

describe("product: reviewers and other products in the category", () => {
  for (const id of ids(db.products)) {
    test(`product ${id}`, async () => {
      const result = await including({
        list: [
          get("product", `/products/${id}`, {
            selects: ["id", "title", "category", "reviews", "related"],
            includes: [
              get("reviewer", "/users", {
                at: "users",
                on: "reviews.reviewerEmail",
                local: "email",
                buildQuery: () => ({ limit: 0, select: "email,username" }),
              }),
              get("related", "/products/category/$1", { params: ["category"], at: "products", query: { limit: 0, select: "title" } }),
            ],
          }),
        ],
      });
      const product = index.product.get(id);
      assert.deepEqual(result.product, {
        id,
        title: product.title,
        category: product.category,
        reviews: product.reviews.map((r) => ({ ...r, reviewer: select(index.userByEmail.get(r.reviewerEmail), ["email", "username"]) })),
        related: index.productsByCategory.get(product.category).map((p) => select(p, ["title"])),
      });
    });
  }
});

describe("recipe: author with their cart and its products", () => {
  for (const id of ids(db.recipes)) {
    test(`recipe ${id}`, async () => {
      const result = await including({
        list: [
          get("recipe", `/recipes/${id}`, {
            selects: ["id", "name", "cuisine", "author"],
            includes: [
              get("author", "/users/$1", {
                params: ["userId"],
                query: { select: "firstName" },
                includes: [
                  get("cart", "/carts/user/$1", {
                    params: ["id"],
                    at: "carts.0",
                    default: null,
                    selects: ["id", "products"],
                    includes: [get("item", "/products/$1", { params: ["products.id"], query: { select: "price" } })],
                  }),
                ],
              }),
            ],
          }),
        ],
      });
      const recipe = index.recipe.get(id);
      const author = index.user.get(recipe.userId);
      const cart = (index.cartsByUser.get(author.id) ?? [])[0];
      assert.deepEqual(result.recipe, {
        id,
        name: recipe.name,
        cuisine: recipe.cuisine,
        author: {
          id: author.id,
          firstName: author.firstName,
          cart: cart
            ? { id: cart.id, products: cart.products.map((line) => ({ ...line, item: select(index.product.get(line.id), ["price"]) })) }
            : null,
        },
      });
    });
  }
});

describe("todo: owner by batched join, checked over pages", () => {
  for (let skip = 0; skip < db.todos.length; skip += 30) {
    test(`todos ${skip + 1}-${Math.min(skip + 30, db.todos.length)}`, async () => {
      const result = await including({
        list: [
          get("todos", "/todos", {
            query: { limit: 30, skip },
            at: "todos",
            includes: [get("owner", "/users", { at: "users", on: "userId", local: "id", buildQuery: () => ({ limit: 0, select: "username" }) })],
          }),
        ],
      });
      assert.deepEqual(
        result.todos,
        db.todos.slice(skip, skip + 30).map((t) => ({ ...t, owner: select(index.user.get(t.userId), ["username"]) }))
      );
    });
  }
});
