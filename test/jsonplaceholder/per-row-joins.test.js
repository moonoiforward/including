// Per-row joins: `params` (value in the URL) and `each` (value in the query),
// one request per row. These suit one-to-many relations such as a user's todos.
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { including, combining } = require("../..");
const { useJsonPlaceholder, requests, byId, where, pick, sentTo, get, API } = require("../helpers/jsonplaceholder");

useJsonPlaceholder();

const ids = (rows) => rows.map((r) => ({ id: r.id }));

describe("params: value from the parent row in the URL", () => {
  test("a post with its comments through /posts/$1/comments", async () => {
    const result = await including({
      list: [get("post", "/posts/2", { includes: [get("comments", "/posts/$1/comments", { params: ["id"], selects: ["id"] })] })],
    });
    assert.deepEqual(result.post.comments, ids(where("comments", "postId", 2)));
    assert.deepEqual(requests.map((r) => r.path), ["/posts/2", "/posts/2/comments"]);
  });

  test("users with their todos: one request per user, in order", async () => {
    const result = await including({
      list: [get("users", "/users", { query: { id: [1, 2, 3] }, includes: [get("todos", "/users/$1/todos", { params: ["id"], query: { _limit: 2 }, selects: ["id"] })] })],
    });
    for (const user of result.users) {
      assert.deepEqual(user.todos, ids(where("todos", "userId", user.id).slice(0, 2)));
    }
    assert.deepEqual(sentTo("/users/2/todos")[0].search, "?_limit=2");
    assert.equal(requests.length, 4);
  });

  test("a parent field fills a single-row URL", async () => {
    const result = await combining([{ albumId: 4 }, { albumId: 40 }], {
      includes: [get("album", "/albums/$1", { params: ["albumId"] })],
    });
    assert.deepEqual(result.map((r) => r.album), [byId("albums", 4), byId("albums", 40)]);
  });

  test("two placeholders in one URL", async () => {
    const result = await combining({ kind: "users", ref: 5 }, { includes: [get("row", "/$1/$2", { params: ["kind", "ref"] })] });
    assert.deepEqual(result.row, byId("users", 5));
    assert.equal(requests[0].path, "/users/5");
  });

  test("a failed row gets its default and the others are unaffected", async () => {
    const result = await combining([{ id: 1 }, { id: 9999 }, { id: 3 }], {
      includes: [get("post", "/posts/$1", { params: ["id"], default: "missing", selects: ["id", "userId"] })],
    });
    assert.deepEqual(result.map((r) => r.post), [pick(byId("posts", 1), ["id", "userId"]), "missing", pick(byId("posts", 3), ["id", "userId"])]);
  });
});

describe("each: value from the parent row in the query", () => {
  test("posts with their comments through /comments?postId=", async () => {
    const result = await including({
      list: [get("posts", "/posts", { query: { userId: 1, _limit: 3 }, includes: [get("comments", "/comments", { on: "id", foreign: "postId", each: true, selects: ["id"] })] })],
    });
    for (const post of result.posts) assert.deepEqual(post.comments, ids(where("comments", "postId", post.id)));
    assert.deepEqual(sentTo("/comments").map((r) => r.query.get("postId")), ["1", "2", "3"]);
  });

  test("users with their albums, plus a starter query", async () => {
    const result = await including({
      list: [get("users", "/users", { query: { id: [4, 6] }, includes: [get("albums", "/albums", { on: "id", foreign: "userId", each: true, query: { _limit: 3 }, selects: ["id", "title"] })] })],
    });
    for (const user of result.users) {
      assert.deepEqual(user.albums, where("albums", "userId", user.id).slice(0, 3).map((a) => pick(a, ["id", "title"])));
    }
    sentTo("/albums").forEach((r) => assert.equal(r.query.get("_limit"), "3"));
  });

  test("each on a one-to-one relation still returns a list", async () => {
    const result = await combining([{ userId: 2 }], { includes: [get("users", "/users", { on: "userId", foreign: "id", each: true, selects: ["id"] })] });
    assert.deepEqual(result[0].users, [{ id: 2 }]);
  });

  test("a value with no rows gives an empty list", async () => {
    const result = await combining([{ id: 777 }], { includes: [get("todos", "/todos", { on: "id", foreign: "userId", each: true })] });
    assert.deepEqual(result[0].todos, []);
  });

  test("each sends one request per row even for repeated values", async () => {
    await combining([{ id: 1 }, { id: 1 }, { id: 2 }], { includes: [get("todos", "/todos", { on: "id", foreign: "userId", each: true, query: { _limit: 1 } })] });
    assert.deepEqual(requests.map((r) => r.query.get("userId")), ["1", "1", "2"]);
  });

  test("the URL can come from replaces", async () => {
    const result = await combining([{ id: 9 }], {
      replaces: { "{jp}": API },
      includes: [{ model: "todos", method: "GET", url: "{jp}/todos", on: "id", foreign: "userId", each: true, selects: ["id"] }],
    });
    assert.deepEqual(result[0].todos, ids(where("todos", "userId", 9)));
  });
});
