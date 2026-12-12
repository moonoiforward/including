// Shaping the result: selects, excludes, at, frame, whole and default.
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { including, combining } = require("../..");
const { useJsonPlaceholder, byId, where, pick, batch, get } = require("../helpers/jsonplaceholder");

useJsonPlaceholder();

const one = async (path, extra) => (await including({ list: [get("x", path, extra)] })).x;

describe("selects and excludes", () => {
  test("selects keeps nested fields by dot path", async () => {
    assert.deepEqual(await one("/users/1", { selects: ["name", "address.city", "address.geo.lat", "company.name"] }), {
      name: "Leanne Graham",
      address: { city: "Gwenborough", geo: { lat: "-37.3159" } },
      company: { name: "Romaguera-Crona" },
    });
  });

  test("selects applies to every row of a list", async () => {
    const rows = await one("/users", { query: { id: [1, 2] }, selects: ["id", "address.zipcode"] });
    assert.deepEqual(rows, [1, 2].map((id) => ({ id, address: { zipcode: byId("users", id).address.zipcode } })));
  });

  test("excludes drops fields and keeps the rest", async () => {
    const { address, company, ...rest } = byId("users", 3);
    assert.deepEqual(await one("/users/3", { excludes: ["address", "company"] }), rest);
  });

  test("excludes a nested field", async () => {
    const user = structuredClone(byId("users", 4));
    delete user.address.geo;
    assert.deepEqual(await one("/users/4", { excludes: ["address.geo"] }), user);
  });

  test("selects runs after the includes, so include names must be listed", async () => {
    const kept = await one("/posts/1", { selects: ["id", "author"], includes: [get("author", "/users/$1", { params: ["userId"], selects: ["name"] })] });
    assert.deepEqual(kept, { id: 1, author: { name: "Leanne Graham" } });
    const dropped = await one("/posts/1", { selects: ["id"], includes: [get("author", "/users/$1", { params: ["userId"] })] });
    assert.deepEqual(dropped, { id: 1 });
  });
});

describe("at, frame and whole", () => {
  test("at reads an embedded list before the includes run", async () => {
    const rows = await one("/posts/1", {
      query: { _embed: "comments" },
      at: "comments",
      selects: ["id", "post"],
      includes: [batch("post", "posts", "postId", { selects: ["id", "userId"] })],
    });
    assert.deepEqual(rows, where("comments", "postId", 1).map((c) => ({ id: c.id, post: { id: 1, userId: 1 } })));
  });

  test("at on an include picks one field of the response", async () => {
    const result = await combining([{ userId: 5 }], { includes: [get("city", "/users/$1", { params: ["userId"], at: "address.city" })] });
    assert.equal(result[0].city, byId("users", 5).address.city);
  });

  test("a missing at path gives null", async () => {
    const result = await combining([{ userId: 5 }], { includes: [get("x", "/users/$1", { params: ["userId"], at: "no.such.path" })] });
    assert.equal(result[0].x, null);
  });

  test("whole keeps the full response even with at", async () => {
    const result = await combining([{ userId: 5 }], { includes: [get("user", "/users/$1", { params: ["userId"], at: "address", whole: true })] });
    assert.deepEqual(result[0].user, byId("users", 5));
  });

  test("frame wraps a top-level response", async () => {
    assert.deepEqual(await one("/posts/1", { frame: "item", selects: ["item.id"] }), { item: { id: 1 } });
  });
});

describe("default", () => {
  test("a failed include writes its default", async () => {
    const result = await combining([{ userId: 1 }], { includes: [get("x", "/nope/$1", { params: ["userId"], default: "none" })] });
    assert.deepEqual(result, [{ userId: 1, x: "none" }]);
  });

  test("without default a failed include writes null", async () => {
    const result = await combining({ userId: 1 }, { includes: [get("x", "/nope/$1", { params: ["userId"] })] });
    assert.equal(result.x, null);
  });

  test("an object default is written as is", async () => {
    const fallback = { id: 0, name: "unknown" };
    const result = await combining({ id: 12345 }, { includes: [get("post", "/posts/$1", { params: ["id"], default: fallback })] });
    assert.deepEqual(result.post, fallback);
  });

  test("a successful include ignores its default", async () => {
    const result = await combining({ id: 10 }, { includes: [get("post", "/posts/$1", { params: ["id"], default: "none", selects: ["id"] })] });
    assert.deepEqual(result.post, pick(byId("posts", 10), ["id"]));
  });
});
