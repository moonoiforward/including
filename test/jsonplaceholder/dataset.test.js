// Many cases generated from the live data: every post, every user, and the
// albums and todos in pages, each checked against the rows loaded up front.
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { including } = require("../..");
const { useJsonPlaceholder, data, byId, where, unique, ascending, pick, sentTo, sentIds, batch, get } =
  require("../helpers/jsonplaceholder");

useJsonPlaceholder();

describe("every post with its author (params) and comment ids (params)", () => {
  for (let id = 1; id <= 100; id++) {
    test(`post ${id}`, async () => {
      const result = await including({
        list: [
          get("post", `/posts/${id}`, {
            selects: ["id", "title", "author", "comments"],
            includes: [
              get("author", "/users/$1", { params: ["userId"], selects: ["id", "email"] }),
              get("comments", "/posts/$1/comments", { params: ["id"], selects: ["id"] }),
            ],
          }),
        ],
      });
      const post = byId("posts", id);
      assert.deepEqual(result.post, {
        id,
        title: post.title,
        author: pick(byId("users", post.userId), ["id", "email"]),
        comments: where("comments", "postId", id).map((c) => ({ id: c.id })),
      });
    });
  }
});

describe("every user with posts (batched by userId[]), todos (each) and albums (params)", () => {
  for (let id = 1; id <= 10; id++) {
    test(`user ${id}`, async () => {
      const result = await including({
        list: [
          get("user", `/users/${id}`, {
            selects: ["id", "username", "todos", "albums"],
            includes: [
              get("todos", "/todos", { on: "id", foreign: "userId", each: true, selects: ["id", "completed"] }),
              get("albums", "/users/$1/albums", { params: ["id"], selects: ["id"] }),
            ],
          }),
          get("posts", "/posts", { query: { userId: [id] }, selects: ["id", "author"], includes: [batch("author", "users", "userId", { selects: ["id"] })] }),
        ],
      });
      assert.deepEqual(result.user, {
        id,
        username: byId("users", id).username,
        todos: where("todos", "userId", id).map((t) => pick(t, ["id", "completed"])),
        albums: where("albums", "userId", id).map((a) => ({ id: a.id })),
      });
      assert.deepEqual(result.posts, where("posts", "userId", id).map((p) => ({ id: p.id, author: { id } })));
      assert.deepEqual(sentIds(sentTo("/users")[0]), [id]);
    });
  }
});

describe("albums in pages of 10 with their owners (batched)", () => {
  for (let start = 0; start < 100; start += 10) {
    test(`albums ${start + 1}-${start + 10}`, async () => {
      const result = await including({
        list: [get("albums", "/albums", { query: { _start: start, _limit: 10 }, includes: [batch("owner", "users", "userId", { selects: ["id", "name"] })] })],
      });
      const page = data.albums.slice(start, start + 10);
      assert.deepEqual(result.albums, page.map((a) => ({ ...a, owner: pick(byId("users", a.userId), ["id", "name"]) })));
      assert.deepEqual(sentIds(sentTo("/users")[0]), unique(page.map((a) => a.userId)));
    });
  }
});

describe("comments in pages of 50 with their posts (batched)", () => {
  for (let start = 0; start < 500; start += 50) {
    test(`comments ${start + 1}-${start + 50}`, async () => {
      const result = await including({
        list: [get("comments", "/comments", { query: { _start: start, _limit: 50 }, includes: [batch("post", "posts", "postId", { selects: ["id", "userId"] })] })],
      });
      assert.equal(result.comments.length, 50);
      assert.equal(sentTo("/posts").length, 1);
      assert.deepEqual(sentIds(sentTo("/posts")[0]), unique(result.comments.map((c) => c.postId)));
      result.comments.forEach((c) => assert.deepEqual(c.post, pick(byId("posts", c.postId), ["id", "userId"])));
    });
  }
});

describe("todos in pages of 20: owner (batched) and a branch of distinct owners", () => {
  for (let start = 0; start < 200; start += 20) {
    test(`todos ${start + 1}-${start + 20}`, async () => {
      const result = await including({
        list: [
          get("todos", "/todos", {
            query: { _start: start, _limit: 20 },
            branches: [batch("owners", "users", "data.userId", { local: undefined, selects: ["id"] })],
          }),
        ],
      });
      const page = data.todos.slice(start, start + 20);
      assert.deepEqual(result.todos.data, page);
      assert.deepEqual(result.todos.owners, ascending(unique(page.map((t) => t.userId))).map((id) => ({ id })));
    });
  }
});
