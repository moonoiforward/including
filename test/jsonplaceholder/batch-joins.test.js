// Batched joins (`on` / `foreign` / `local` without `each`): one request with
// every id as id[], answered with exactly the rows the join needs.
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { including, combining } = require("../..");
const { useJsonPlaceholder, data, requests, byId, where, unique, ascending, pick, sentTo, sentIds, batch, get } =
  require("../helpers/jsonplaceholder");

useJsonPlaceholder();

describe("batched join: posts with their authors", () => {
  test("three posts by three authors: 2 requests, exact ids, exact authors", async () => {
    const result = await including({
      list: [get("posts", "/posts", { query: { id: [1, 11, 21] }, includes: [batch("author", "users", "userId", { selects: ["id", "name", "email"] })] })],
    });
    assert.equal(requests.length, 2);
    assert.deepEqual(sentIds(sentTo("/users")[0]), [1, 2, 3]);
    for (const post of result.posts) {
      assert.deepEqual(post.author, pick(byId("users", post.userId), ["id", "name", "email"]));
    }
  });

  test("the include receives only the users it asked for", async () => {
    let received;
    const ids = [5, 15, 25, 95];
    await including({
      list: [get("posts", "/posts", { query: { id: ids }, includes: [batch("author", "users", "userId", { onSuccess: (_e, _r, body) => (received = body) })] })],
    });
    assert.deepEqual(received.map((u) => u.id), ascending(unique(ids.map((id) => byId("posts", id).userId))));
  });

  test("all 100 posts: one request for the 10 distinct authors", async () => {
    const result = await including({ list: [get("posts", "/posts", { includes: [batch("author", "users", "userId")] })] });
    assert.equal(result.posts.length, 100);
    assert.equal(sentTo("/users").length, 1);
    assert.deepEqual(ascending(sentIds(sentTo("/users")[0])), ascending(unique(data.posts.map((p) => p.userId))));
    result.posts.forEach((post) => assert.deepEqual(post.author, byId("users", post.userId)));
  });

  test("an id the server does not have leaves that row null", async () => {
    const result = await combining([{ title: "real", userId: 4 }, { title: "ghost", userId: 999 }], { includes: [batch("author", "users", "userId")] });
    assert.deepEqual(result[0].author, byId("users", 4));
    assert.equal(result[1].author, null);
    assert.deepEqual(sentIds(requests[0]), [4, 999]);
  });

  test("selects on the include must keep the `local` field", async () => {
    const result = await combining([{ userId: 6 }], { includes: [batch("author", "users", "userId", { selects: ["id", "website"] })] });
    assert.deepEqual(result[0].author, pick(byId("users", 6), ["id", "website"]));
  });
});

describe("batched join: options", () => {
  test("duplicate defaults to true and sends one id per row", async () => {
    const rows = data.posts.slice(0, 12);
    await combining(rows, { includes: [{ ...batch("author", "users", "userId"), duplicate: undefined }] });
    assert.deepEqual(sentIds(requests[0]), rows.map((p) => p.userId));
  });

  test("duplicate: false sends each id once, in first-seen order", async () => {
    const rows = [9, 3, 9, 1, 3].map((userId) => ({ userId }));
    await combining(rows, { includes: [batch("author", "users", "userId")] });
    assert.deepEqual(sentIds(requests[0]), [9, 3, 1]);
  });

  test("delimiter sends id=4,5, which JSONPlaceholder ignores, so no row matches", async () => {
    const result = await combining([{ userId: 4 }, { userId: 5 }], { includes: [batch("author", "users", "userId", { delimiter: "," })] });
    assert.equal(requests[0].query.get("id"), "4,5");
    assert.deepEqual(result.map((r) => r.author), [null, null]);
  });

  test("foreign can be another field: comments by postId[]", async () => {
    const result = await combining([{ id: 3 }, { id: 4 }], {
      includes: [batch("comment", "comments", "id", { foreign: "postId", local: "postId" })],
    });
    assert.deepEqual(sentIds(requests[0], "postId[]"), [3, 4]);
    // a single `on` value receives the first matching row
    assert.deepEqual(result.map((r) => r.comment), [where("comments", "postId", 3)[0], where("comments", "postId", 4)[0]]);
  });

  test("an array `on` value receives every matching row", async () => {
    const result = await combining({ ids: [1, 3, 5] }, { includes: [batch("users", "users", "ids", { selects: ["id", "name"] })] });
    assert.deepEqual(sentIds(requests[0]), [1, 3, 5]);
    assert.deepEqual(result.users, [1, 3, 5].map((id) => pick(byId("users", id), ["id", "name"])));
  });

  test("a nested `on` path writes the result next to that field", async () => {
    const rows = [{ meta: { owner: 2 } }, { meta: { owner: 7 } }];
    const result = await combining(rows, { includes: [batch("user", "users", "meta.owner", { selects: ["id", "username"] })] });
    assert.deepEqual(sentIds(requests[0]), [2, 7]);
    assert.deepEqual(result, [2, 7].map((id) => ({ meta: { owner: id, user: pick(byId("users", id), ["id", "username"]) } })));
  });

  test("buildQuery can send the id[] list itself", async () => {
    const rows = data.posts.filter((p) => p.id % 20 === 0);
    const result = await combining(rows, {
      includes: [{ ...batch("author", "users", "userId"), foreign: undefined, buildQuery: (posts) => ({ id: unique(posts.map((p) => p.userId)) }) }],
    });
    assert.deepEqual(sentIds(requests[0]), unique(rows.map((p) => p.userId)));
    result.forEach((post) => assert.deepEqual(post.author, byId("users", post.userId)));
  });

  test("join values match across number and string", async () => {
    const result = await combining([{ userId: "8" }], { includes: [batch("author", "users", "userId")] });
    assert.deepEqual(result[0].author, byId("users", 8));
  });
});
