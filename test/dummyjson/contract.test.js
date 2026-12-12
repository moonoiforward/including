// Checks that the local test server answers like https://dummyjson.com.
// Offline it checks the local stand-in; with DUMMYJSON_ONLINE=1 it checks the real API.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { useDummyJson } = require("../helpers/dummyjson-server");
const { db, index, select, clone } = require("../helpers/dummyjson-data");

const dj = useDummyJson();

async function call(route, init) {
  await dj.pace();
  const response = await fetch(dj.api + route, init);
  const text = await response.text();
  let body = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {}
  return { status: response.status, body };
}

const COLLECTIONS = ["users", "posts", "comments", "products", "carts", "todos", "recipes"];

for (const name of COLLECTIONS) {
  test(`contract: /${name} defaults to 30 rows with paging metadata`, async () => {
    const { status, body } = await call(`/${name}`);
    assert.equal(status, 200);
    assert.equal(body.total, db[name].length);
    assert.equal(body.skip, 0);
    assert.equal(body.limit, Math.min(30, db[name].length));
    assert.deepEqual(body[name], db[name].slice(0, 30));
  });

  test(`contract: /${name}?limit=0 returns every row`, async () => {
    const { body } = await call(`/${name}?limit=0`);
    assert.deepEqual(body[name], db[name]);
    assert.equal(body.limit, db[name].length);
  });

  test(`contract: /${name}/:id returns one row and 404s past the end`, async () => {
    const last = db[name][db[name].length - 1];
    assert.deepEqual((await call(`/${name}/${last.id}`)).body, last);
    const missing = await call(`/${name}/${last.id + 1000}`);
    assert.equal(missing.status, 404);
    assert.match(missing.body.message, /with id '\d+' not found$/);
  });
}

test("contract: skip, limit and select", async () => {
  const { body } = await call("/users?limit=2&skip=5&select=firstName,age");
  assert.deepEqual(body, {
    users: db.users.slice(5, 7).map((u) => select(u, ["firstName", "age"])),
    total: db.users.length,
    skip: 5,
    limit: 2,
  });
});

test("contract: select ignores nested and unknown fields", async () => {
  const { body } = await call("/users?limit=1&select=hair.color,nope,age");
  assert.deepEqual(body.users, [{ id: 1, age: db.users[0].age }]);
});

test("contract: skip past the end returns an empty page", async () => {
  const { body } = await call("/users?limit=2&skip=300");
  assert.deepEqual(body, { users: [], total: db.users.length, skip: 300, limit: 0 });
});

test("contract: sortBy and order", async () => {
  const { body } = await call("/users?limit=3&sortBy=age&order=asc&select=age");
  const expected = clone(db.users)
    .sort((a, b) => a.age - b.age)
    .slice(0, 3)
    .map((u) => ({ id: u.id, age: u.age }));
  assert.deepEqual(body.users, expected);
});

test("contract: invalid limit and id are 400s with a message", async () => {
  assert.deepEqual(await call("/posts?limit=-1"), {
    status: 400,
    body: { message: "Invalid 'limit' - should be a positive number" },
  });
  assert.deepEqual(await call("/posts/abc"), {
    status: 400,
    body: { message: "Invalid post id 'abc'" },
  });
});

test("contract: /users/filter matches a nested key exactly", async () => {
  const { body } = await call("/users/filter?key=hair.color&value=Brown&limit=0&select=hair");
  const expected = db.users.filter((u) => u.hair.color === "Brown");
  assert.equal(body.total, expected.length);
  assert.deepEqual(body.users.map((u) => u.id), expected.map((u) => u.id));
  const lower = await call("/users/filter?key=hair.color&value=brown&limit=0");
  assert.equal(lower.body.total, 0);
});

test("contract: relation routes", async () => {
  const user = db.users[0];
  assert.deepEqual(
    (await call(`/users/${user.id}/posts?limit=0`)).body.posts,
    index.postsByUser.get(user.id) ?? []
  );
  assert.deepEqual(
    (await call(`/posts/user/${user.id}?limit=0`)).body.posts,
    index.postsByUser.get(user.id) ?? []
  );
  assert.deepEqual((await call(`/carts/user/${user.id}`)).body.carts, index.cartsByUser.get(user.id));
  assert.deepEqual(
    (await call(`/comments/post/1?limit=0`)).body.comments,
    index.commentsByPost.get(1)
  );
  assert.deepEqual(
    (await call("/products/category/smartphones?limit=0")).body.products,
    index.productsByCategory.get("smartphones")
  );
  assert.deepEqual((await call("/posts/tags")).body, db.postTags);
  // /users/:id/carts ignores select; /carts/user/:id honors it.
  assert.deepEqual((await call(`/users/${user.id}/carts?select=id`)).body.carts, index.cartsByUser.get(user.id));
  assert.deepEqual(
    (await call(`/carts/user/${user.id}?select=total`)).body.carts,
    index.cartsByUser.get(user.id).map((c) => ({ id: c.id, total: c.total }))
  );
  const missingUser = await call("/posts/user/9999");
  assert.deepEqual(missingUser, { status: 404, body: { message: "User with id '9999' not found" } });
});

test("contract: write routes echo the change without storing it", async () => {
  const json = { "content-type": "application/json" };
  const added = await call("/posts/add", {
    method: "POST",
    headers: json,
    body: JSON.stringify({ title: "New title", userId: 5, body: "b" }),
  });
  assert.equal(added.status, 201);
  assert.deepEqual(added.body, { id: db.posts.length + 1, title: "New title", userId: 5, body: "b" });

  const put = await call("/posts/1", { method: "PUT", headers: json, body: JSON.stringify({ title: "Changed" }) });
  assert.equal(put.body.id, 1);
  assert.equal(put.body.title, "Changed");
  assert.equal(put.body.userId, index.post.get(1).userId);

  const removed = await call("/posts/1", { method: "DELETE" });
  assert.equal(removed.body.isDeleted, true);
  assert.equal(typeof removed.body.deletedOn, "string");

  const cart = await call("/carts/add", {
    method: "POST",
    headers: json,
    body: JSON.stringify({ userId: 5, products: [{ id: 1, quantity: 2 }, { id: 50, quantity: 1 }] }),
  });
  assert.equal(cart.status, 201);
  assert.equal(cart.body.userId, 5);
  assert.equal(cart.body.totalProducts, 2);
  assert.equal(cart.body.totalQuantity, 3);
  assert.deepEqual(cart.body.products.map((p) => p.title), [index.product.get(1).title, index.product.get(50).title]);
});

test("contract: /http status routes", async () => {
  assert.deepEqual(await call("/http/404/Not%20here"), {
    status: 404,
    body: { status: 404, title: "Not here", type: "about:blank", detail: "Not here", message: "Not here" },
  });
  assert.deepEqual(await call("/http/201/made"), { status: 201, body: { status: 201, message: "made" } });
  assert.deepEqual(await call("/http/204"), { status: 204, body: null });
});

test("contract: unknown routes return an HTML 404 page", async () => {
  const { status, body } = await call("/nope");
  assert.equal(status, 404);
  assert.match(body, /^<!DOCTYPE html>/);
});

test("contract: fixture relations are consistent", () => {
  for (const post of db.posts) assert.ok(index.user.has(post.userId), `post ${post.id}`);
  for (const comment of db.comments) {
    assert.ok(index.post.has(comment.postId), `comment ${comment.id} post`);
    assert.ok(index.user.has(comment.user.id), `comment ${comment.id} user`);
  }
  for (const cart of db.carts) {
    assert.ok(index.user.has(cart.userId), `cart ${cart.id}`);
    for (const item of cart.products) assert.ok(index.product.has(item.id), `cart ${cart.id} product`);
  }
  for (const product of db.products) {
    for (const review of product.reviews) {
      assert.ok(index.userByEmail.has(review.reviewerEmail), `product ${product.id} reviewer`);
    }
  }
});
