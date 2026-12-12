// Includes inside includes, and branches that build a separate list.
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { including } = require("../..");
const { useJsonPlaceholder, data, requests, byId, where, unique, ascending, pick, sentIds, batch, get } =
  require("../helpers/jsonplaceholder");

useJsonPlaceholder();

describe("nested includes", () => {
  test("comments → post → author: one batched request per level", async () => {
    const commentIds = [1, 6, 51, 101, 251, 499];
    const result = await including({
      list: [
        get("comments", "/comments", {
          query: { id: commentIds },
          selects: ["id", "email", "post.id", "post.title", "post.author.name"],
          includes: [{ ...batch("post", "posts", "postId"), includes: [batch("author", "users", "userId")] }],
        }),
      ],
    });
    assert.deepEqual(requests.map((r) => r.path), ["/comments", "/posts", "/users"]);
    const postIds = commentIds.map((id) => byId("comments", id).postId);
    assert.deepEqual(sentIds(requests[1]), unique(postIds));
    assert.deepEqual(ascending(sentIds(requests[2])), ascending(unique(postIds.map((id) => byId("posts", id).userId))));
    for (const comment of result.comments) {
      const post = byId("posts", byId("comments", comment.id).postId);
      assert.deepEqual(comment, {
        id: comment.id,
        email: byId("comments", comment.id).email,
        post: { id: post.id, title: post.title, author: { name: byId("users", post.userId).name } },
      });
    }
  });

  test("user → albums (params) → photos (params), three levels", async () => {
    const result = await including({
      list: [
        get("user", "/users/2", {
          selects: ["id", "albums"],
          includes: [
            get("albums", "/users/$1/albums", {
              params: ["id"],
              query: { _limit: 2 },
              selects: ["id", "photos"],
              includes: [get("photos", "/albums/$1/photos", { params: ["id"], query: { _limit: 3 }, selects: ["id"] })],
            }),
          ],
        }),
      ],
    });
    const albums = where("albums", "userId", 2).slice(0, 2);
    assert.deepEqual(result.user, {
      id: 2,
      albums: albums.map((a) => ({ id: a.id, photos: where("photos", "albumId", a.id).slice(0, 3).map((p) => ({ id: p.id })) })),
    });
  });

  test("sibling includes: post with author, comments and the author's todos", async () => {
    const result = await including({
      list: [
        get("post", "/posts/45", {
          selects: ["id", "author", "comments"],
          includes: [
            get("comments", "/posts/$1/comments", { params: ["id"], selects: ["email"] }),
            get("author", "/users/$1", {
              params: ["userId"],
              selects: ["id", "username", "todos"],
              includes: [get("todos", "/todos", { on: "id", foreign: "userId", each: true, query: { completed: false }, selects: ["id"] })],
            }),
          ],
        }),
      ],
    });
    const post = byId("posts", 45);
    const author = byId("users", post.userId);
    assert.deepEqual(result.post, {
      id: 45,
      comments: where("comments", "postId", 45).map((c) => ({ email: c.email })),
      author: {
        id: author.id,
        username: author.username,
        todos: data.todos.filter((t) => t.userId === author.id && !t.completed).map((t) => ({ id: t.id })),
      },
    });
  });
});

describe("branches", () => {
  test("a batched branch is the server's filtered answer: the distinct authors", async () => {
    const result = await including({
      list: [get("posts", "/posts", { query: { id: [1, 2, 11, 12, 41] }, branches: [batch("authors", "users", "data.userId", { local: undefined, selects: ["id", "name"] })] })],
    });
    assert.equal(result.posts.data.length, 5);
    const expected = ascending(unique(result.posts.data.map((p) => p.userId))).map((id) => pick(byId("users", id), ["id", "name"]));
    assert.deepEqual(result.posts.authors, expected);
  });

  test("a params branch returns one entry per row", async () => {
    const result = await including({
      list: [get("posts", "/posts", { query: { id: [1, 2] }, branches: [get("comments", "/posts/$1/comments", { params: ["data.id"], selects: ["id"] })] })],
    });
    assert.deepEqual(result.posts.comments, [1, 2].map((id) => where("comments", "postId", id).map((c) => ({ id: c.id }))));
  });

  test("frame renames the wrapper key", async () => {
    const result = await including({
      list: [get("albums", "/albums", { query: { id: [3, 30] }, frame: "items", branches: [batch("owners", "users", "items.userId", { local: undefined, selects: ["id"] })] })],
    });
    assert.deepEqual(result.albums.items, [byId("albums", 3), byId("albums", 30)]);
    assert.deepEqual(result.albums.owners, ascending(unique([3, 30].map((id) => byId("albums", id).userId))).map((id) => ({ id })));
  });

  test("an include and a branch on the same list", async () => {
    const result = await including({
      list: [
        get("todos", "/todos", {
          query: { id: [1, 21, 41] },
          includes: [batch("owner", "users", "data.userId", { selects: ["id", "username"] })],
          branches: [batch("owners", "users", "data.userId", { local: undefined, selects: ["id"] })],
        }),
      ],
    });
    for (const todo of result.todos.data) assert.deepEqual(todo.owner, pick(byId("users", todo.userId), ["id", "username"]));
    assert.deepEqual(result.todos.owners, [1, 2, 3].map((id) => ({ id })));
  });
});
