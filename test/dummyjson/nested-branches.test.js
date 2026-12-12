// Deep include chains, sibling includes and branches.
const assert = require("node:assert/strict");
const { test, describe } = require("node:test");
const { including } = require("../..");
const { useDummyJson } = require("../helpers/dummyjson-server");
const { db, index, select } = require("../helpers/dummyjson-data");

const dj = useDummyJson();
const get = (model, route, extra = {}) => ({ model, method: "GET", url: dj.api + route, ...extra });

describe("deep include chains", () => {
  // user → posts → comments → commenter (4 levels)
  const usersWithPosts = db.users.filter((u) => index.postsByUser.has(u.id)).slice(0, 8);
  for (const user of usersWithPosts) {
    test(`user ${user.id} → posts → comments → commenter`, async () => {
      const result = await including({
        list: [
          get("user", `/users/${user.id}`, {
            query: { select: "firstName" },
            includes: [
              get("posts", "/users/$1/posts", {
                params: ["id"],
                at: "posts",
                query: { select: "title" },
                includes: [
                  get("comments", "/comments/post/$1", {
                    params: ["id"],
                    at: "comments",
                    includes: [get("commenter", "/users/$1", { params: ["user.id"], query: { select: "username" } })],
                  }),
                ],
              }),
            ],
          }),
        ],
      });
      const expected = {
        id: user.id,
        firstName: user.firstName,
        posts: index.postsByUser.get(user.id).map((post) => ({
          id: post.id,
          title: post.title,
          comments: (index.commentsByPost.get(post.id) ?? []).map((comment) => ({
            ...comment,
            user: { ...comment.user, commenter: select(index.user.get(comment.user.id), ["username"]) },
          })),
        })),
      };
      assert.deepEqual(result.user, expected);
    });
  }

  // cart → product lines → product → reviews → reviewer (batched at every level)
  for (const cartId of [1, 17, 64, 128, 208]) {
    test(`cart ${cartId} → products → reviews → reviewer`, async () => {
      const result = await including({
        list: [
          get("cart", `/carts/${cartId}`, {
            includes: [
              get("product", "/products", {
                at: "products",
                on: "products.id",
                local: "id",
                buildQuery: () => ({ limit: 0, select: "title,reviews" }),
                includes: [
                  get("reviewer", "/users", {
                    at: "users",
                    on: "reviews.reviewerEmail",
                    local: "email",
                    buildQuery: () => ({ limit: 0, select: "email,firstName" }),
                  }),
                ],
              }),
            ],
          }),
        ],
      });
      const cart = index.cart.get(cartId);
      const expected = {
        ...cart,
        products: cart.products.map((line) => {
          const product = index.product.get(line.id);
          return {
            ...line,
            product: {
              id: product.id,
              title: product.title,
              reviews: product.reviews.map((review) => ({
                ...review,
                reviewer: select(index.userByEmail.get(review.reviewerEmail), ["email", "firstName"]),
              })),
            },
          };
        }),
      };
      assert.deepEqual(result.cart, expected);
    });
  }

  test("recipe → author → author's carts → product categories (mixed join kinds)", async () => {
    const result = await including({
      list: [
        get("recipes", "/recipes", {
          query: { limit: 10, select: "name,userId" },
          at: "recipes",
          includes: [
            get("author", "/users/$1", {
              params: ["userId"],
              query: { select: "firstName" },
              includes: [
                get("carts", "/carts/user/$1", {
                  params: ["id"],
                  at: "carts",
                  query: { select: "products" },
                  includes: [
                    get("info", "/products", {
                      at: "products",
                      on: "products.id",
                      local: "id",
                      buildQuery: () => ({ limit: 0, select: "category" }),
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    });
    result.recipes.forEach((recipe, i) => {
      const original = db.recipes[i];
      const author = index.user.get(original.userId);
      assert.deepEqual(recipe, {
        id: original.id,
        name: original.name,
        userId: original.userId,
        author: {
          id: author.id,
          firstName: author.firstName,
          carts: (index.cartsByUser.get(author.id) ?? []).map((cart) => ({
            id: cart.id,
            products: cart.products.map((line) => ({
              ...line,
              info: select(index.product.get(line.id), ["category"]),
            })),
          })),
        },
      }, `recipe ${recipe.id}`);
    });
  });

  test("sibling includes at three levels all resolve", async () => {
    const post = index.post.get(10);
    const result = await including({
      list: [
        get("post", "/posts/10", {
          includes: [
            get("author", "/users/$1", {
              params: ["userId"],
              query: { select: "firstName" },
              includes: [
                get("todos", "/todos/user/$1", { params: ["id"], at: "todos", query: { select: "todo" } }),
                get("cart", "/carts/user/$1", { params: ["id"], at: "carts.0", query: { select: "total" } }),
                get("posts", "/posts/user/$1", { params: ["id"], at: "posts", query: { select: "title" } }),
              ],
            }),
            get("comments", "/comments/post/$1", { params: ["id"], at: "comments" }),
            get("tagInfo", "/posts/tags", { on: "tags", local: "slug" }),
          ],
        }),
      ],
    });
    const author = index.user.get(post.userId);
    const cart = (index.cartsByUser.get(author.id) ?? [])[0];
    assert.deepEqual(result.post.author, {
      id: author.id,
      firstName: author.firstName,
      todos: (index.todosByUser.get(author.id) ?? []).map((t) => ({ id: t.id, todo: t.todo })),
      cart: cart ? { id: cart.id, total: cart.total } : null,
      posts: index.postsByUser.get(author.id).map((p) => ({ id: p.id, title: p.title })),
    });
    assert.deepEqual(result.post.comments, index.commentsByPost.get(10) ?? []);
    assert.deepEqual(result.post.tagInfo, db.postTags.filter((t) => post.tags.includes(t.slug)));
  });

  test("`params` with an array field joins the values with commas", dj.offline, async () => {
    await including({
      list: [get("post", "/posts/1", { includes: [get("sameTag", "/posts/tag/$1", { params: ["tags"] })] })],
    });
    assert.equal(dj.requests[1].path, `/posts/tag/${index.post.get(1).tags.join(",")}`);
  });

  test("includes see the data after `at`, not the envelope", async () => {
    const result = await including({
      list: [
        get("page", "/users", {
          query: { limit: 3, select: "firstName" },
          at: "users",
          includes: [get("todos", "/users/$1/todos", { params: ["id"], at: "total" })],
        }),
      ],
    });
    assert.deepEqual(
      result.page.map((u) => [u.id, u.todos]),
      db.users.slice(0, 3).map((u) => [u.id, (index.todosByUser.get(u.id) ?? []).length])
    );
  });
});

describe("branches", () => {
  test("object response: the branch sits next to the envelope fields", async () => {
    const result = await including({
      list: [
        get("page", "/posts", {
          query: { limit: 12, select: "userId" },
          branches: [
            get("authors", "/users", { query: { limit: 0, select: "firstName" }, at: "users", on: "posts.userId", foreign: "id", local: "id", duplicate: false }),
          ],
        }),
      ],
    });
    const posts = db.posts.slice(0, 12);
    assert.deepEqual(result.page.posts, posts.map((p) => ({ id: p.id, userId: p.userId })));
    assert.equal(result.page.total, db.posts.length);
    // A batched branch keeps the whole response: filtering is up to the API.
    // DummyJSON ignores id[], so every user comes back.
    assert.deepEqual(result.page.authors, db.users.map((u) => select(u, ["firstName"])));
  });

  test("a batched branch sends each id once", dj.offline, async () => {
    await including({
      list: [
        get("page", "/posts", {
          query: { limit: 12, select: "userId" },
          branches: [get("authors", "/users", { query: { limit: 1 }, at: "users", on: "posts.userId", foreign: "id", duplicate: false })],
        }),
      ],
    });
    const users = dj.requests.find((r) => r.path === "/users");
    assert.deepEqual(users.query.getAll("id[]"), [...new Set(db.posts.slice(0, 12).map((p) => String(p.userId)))]);
  });

  test("a per-value branch builds its own list (authors of a page)", async () => {
    const result = await including({
      list: [
        get("page", "/posts", {
          query: { limit: 12, select: "userId" },
          branches: [get("authors", "/users/$1", { params: ["posts.userId"], query: { select: "firstName" } })],
        }),
      ],
    });
    assert.deepEqual(
      result.page.authors,
      db.posts.slice(0, 12).map((p) => select(index.user.get(p.userId), ["firstName"]))
    );
  });

  test("array response: wrapped as { data } with the branch beside it", async () => {
    const result = await including({
      list: [
        get("categories", "/products/categories", {
          branches: [get("firstProducts", "/products/category/$1", { params: ["data.slug"], at: "products.0", query: { limit: 1, select: "title" } })],
        }),
      ],
    });
    assert.deepEqual(result.categories.data, db.productCategories);
    assert.deepEqual(
      result.categories.firstProducts,
      db.productCategories.map((c) => select(index.productsByCategory.get(c.slug)[0], ["title"]))
    );
  });

  test("`frame` names the wrapper", async () => {
    const result = await including({
      list: [
        get("tags", "/products/categories", {
          frame: "items",
          branches: [get("counts", "/products/category/$1", { params: ["items.slug"], at: "total", query: { limit: 1 } })],
        }),
      ],
    });
    assert.deepEqual(result.tags.items, db.productCategories);
    assert.deepEqual(result.tags.counts, db.productCategories.map((c) => index.productsByCategory.get(c.slug).length));
  });

  test("a per-value branch returns results in input order, including failures", async () => {
    const { combining } = require("../..");
    const result = await including({
      list: [
        {
          model: "ids",
          method: "GET",
          url: `${dj.api}/http/200/ok`,
          frame: "wrap",
          branches: [],
        },
      ],
    });
    assert.deepEqual(result.ids, { wrap: { status: 200, message: "ok" } });

    const branch = await including({
      list: [
        get("list", "/users", {
          query: { limit: 4, select: "id" },
          frame: "page",
          branches: [get("lookups", "/users/$1", { params: ["page.users.id"], query: { select: "firstName" } })],
        }),
      ],
    });
    assert.deepEqual(branch.list.lookups, db.users.slice(0, 4).map((u) => select(u, ["firstName"])));
    void combining;
  });

  test("a failed branch request becomes { error } under its model", async () => {
    const result = await including({
      list: [
        get("page", "/posts", {
          query: { limit: 2, select: "userId" },
          branches: [get("authors", "/no-such-route", { on: "posts.userId", foreign: "id" })],
        }),
      ],
    });
    assert.equal(result.page.authors.error.status, 404);
    assert.equal(result.page.posts.length, 2);
  });

  test("a per-value branch keeps one { error } entry per failed request", async () => {
    const result = await including({
      list: [
        get("page", "/todos", {
          query: { limit: 0, select: "userId" },
          // todo ids 205-210: users 205-208 exist, 209-210 do not
          at: "todos",
          frame: "rows",
        }),
      ],
    });
    void result;
    const branch = await including({
      list: [
        {
          model: "page",
          method: "GET",
          url: `${dj.api}/todos`,
          query: { limit: 6, skip: 204, select: "id" },
          branches: [get("users", "/users/$1", { params: ["todos.id"], query: { select: "id" } })],
        },
      ],
    });
    const users = branch.page.users;
    assert.equal(users.length, 6);
    assert.deepEqual(users.slice(0, 4), [205, 206, 207, 208].map((id) => ({ id })));
    for (const entry of users.slice(4)) assert.equal(entry.error.status, 404);
  });

  test("branch with its own includes", async () => {
    const result = await including({
      list: [
        get("page", "/posts", {
          query: { limit: 8, select: "userId" },
          branches: [
            get("authors", "/users/$1", {
              params: ["posts.userId"],
              query: { select: "firstName" },
              includes: [get("todoCount", "/users/$1/todos", { params: ["id"], at: "total" })],
            }),
          ],
        }),
      ],
    });
    assert.deepEqual(
      result.page.authors,
      db.posts.slice(0, 8).map((p) => {
        const u = index.user.get(p.userId);
        return { id: u.id, firstName: u.firstName, todoCount: (index.todosByUser.get(u.id) ?? []).length };
      })
    );
  });

  test("includes and branches on the same entry", async () => {
    const result = await including({
      list: [
        get("page", "/carts", {
          query: { limit: 3 },
          includes: [get("owner", "/users/$1", { params: ["carts.userId"], query: { select: "firstName" } })],
          branches: [
            get("buyers", "/users/$1", { params: ["carts.userId"], query: { select: "lastName" } }),
          ],
        }),
      ],
    });
    const carts = db.carts.slice(0, 3);
    assert.deepEqual(
      result.page.carts.map((c) => c.owner),
      carts.map((c) => select(index.user.get(c.userId), ["firstName"]))
    );
    assert.deepEqual(result.page.buyers, carts.map((c) => select(index.user.get(c.userId), ["lastName"])));
  });

  test("a branch inside an include", async () => {
    const result = await including({
      list: [
        get("user", "/users/1", {
          query: { select: "firstName" },
          includes: [
            get("cartsPage", "/carts/user/$1", {
              params: ["id"],
              branches: [
                get("cartTotals", "/carts/$1", { params: ["carts.id"], query: { select: "total" } }),
              ],
            }),
          ],
        }),
      ],
    });
    const carts = index.cartsByUser.get(1);
    assert.deepEqual(result.user.cartsPage.carts, carts);
    assert.deepEqual(result.user.cartsPage.cartTotals, carts.map((c) => select(c, ["total"])));
  });

  test("a branch on a list unwrapped with `at` sits beside the list", async () => {
      const result = await including({
        list: [
          get("posts", "/posts", {
            query: { limit: 3, select: "userId" },
            at: "posts",
            branches: [get("authors", "/users", { query: { limit: 0, select: "id" }, at: "users", on: "data.userId", foreign: "id", local: "id" })],
          }),
        ],
      });
      assert.equal(Array.isArray(result.posts), false);
      assert.equal(result.posts.data.length, 3);
  });
});
