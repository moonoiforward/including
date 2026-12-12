// What the tests rely on from JSONPlaceholder itself, checked through the
// library: filters, id[] lists, paging, nested routes and write echoes.
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { including } = require("../..");
const { useJsonPlaceholder, data, requests, where, get } = require("../helpers/jsonplaceholder");

useJsonPlaceholder();

const one = async (path, extra) => (await including({ list: [get("x", path, extra)] })).x;

describe("JSONPlaceholder contract: sizes", () => {
  const sizes = { users: 10, posts: 100, comments: 500, albums: 100, photos: 5000, todos: 200 };
  for (const [name, size] of Object.entries(sizes)) {
    test(`/${name} has ${size} rows`, () => assert.equal(data[name].length, size));
  }
});

describe("JSONPlaceholder contract: filters", () => {
  test("id[] returns exactly the listed rows", async () => {
    const rows = await one("/users", { query: { id: [2, 5, 9] } });
    assert.deepEqual(rows.map((u) => u.id), [2, 5, 9]);
    assert.equal(requests[0].search, "?id[]=2&id[]=5&id[]=9");
  });

  test("a field filter with several values", async () => {
    const rows = await one("/comments", { query: { postId: [1, 2] } });
    assert.deepEqual(rows, [...where("comments", "postId", 1), ...where("comments", "postId", 2)]);
  });

  test("two filters combine with AND", async () => {
    const rows = await one("/todos", { query: { userId: [1, 2], completed: true } });
    const expected = data.todos.filter((t) => [1, 2].includes(t.userId) && t.completed);
    assert.deepEqual(rows, expected);
  });

  test("a joined value id=1,3 matches nothing", async () => {
    assert.deepEqual(await one("/users", { query: { id: "1,3" } }), []);
  });

  test("_start and _limit page through a list", async () => {
    const rows = await one("/posts", { query: { _start: 10, _limit: 3 } });
    assert.deepEqual(rows, data.posts.slice(10, 13));
  });

  test("_sort and _order sort a list", async () => {
    const rows = await one("/posts", { query: { _sort: "id", _order: "desc", _limit: 2 } });
    assert.deepEqual(rows.map((p) => p.id), [100, 99]);
  });

  test("the query string is added after a query already in the URL", async () => {
    const rows = await one("/posts?userId=4", { query: { _limit: 2 } });
    assert.deepEqual(rows, where("posts", "userId", 4).slice(0, 2));
    assert.equal(requests[0].search, "?userId=4&_limit=2");
  });
});

describe("JSONPlaceholder contract: nested routes", () => {
  const routes = [
    ["/posts/7/comments", "comments", "postId", 7],
    ["/users/3/todos", "todos", "userId", 3],
    ["/users/3/albums", "albums", "userId", 3],
    ["/users/3/posts", "posts", "userId", 3],
    ["/albums/12/photos", "photos", "albumId", 12],
  ];
  for (const [path, name, field, value] of routes) {
    test(`${path} matches /${name}?${field}=${value}`, async () => {
      assert.deepEqual(await one(path), where(name, field, value));
    });
  }

  test("_expand=user embeds the parent row", async () => {
    const post = await one("/posts/8", { query: { _expand: "user" } });
    assert.deepEqual(post.user, data.users.find((u) => u.id === post.userId));
  });

  test("_embed=comments embeds the child rows", async () => {
    const post = await one("/posts/8", { query: { _embed: "comments" } });
    assert.deepEqual(post.comments, where("comments", "postId", 8));
  });
});

describe("JSONPlaceholder contract: writes are echoed, not stored", () => {
  test("POST returns the body with id 101", async () => {
    assert.deepEqual(await one("/posts", { method: "POST", body: { title: "t", userId: 2 } }), { title: "t", userId: 2, id: 101 });
  });

  test("PUT replaces the row", async () => {
    assert.deepEqual(await one("/posts/1", { method: "PUT", body: { title: "t" } }), { title: "t", id: 1 });
  });

  test("PATCH merges into the row", async () => {
    assert.deepEqual(await one("/posts/1", { method: "PATCH", body: { title: "t" } }), { ...data.posts[0], title: "t" });
  });

  test("DELETE returns an empty object", async () => {
    assert.deepEqual(await one("/posts/1", { method: "DELETE" }), {});
  });

  test("the row is unchanged afterwards", async () => {
    assert.deepEqual(await one("/posts/1"), data.posts[0]);
  });

});
