// Generated deep joins over JSONPlaceholder resources. Each test walks a
// 10–12 level tree and cycles through posts, users, todos and albums.
const assert = require("node:assert/strict");
const { test, describe } = require("node:test");
const { including } = require("../..");
const { useJsonPlaceholder, get } = require("../helpers/jsonplaceholder");

const jp = useJsonPlaceholder();
const cycle = [
  { key: "posts", model: "posts", route: "/users/$1/posts", param: "id", list: true, query: { _limit: 1 } },
  { key: "author", model: "author", route: "/users/$1", param: "userId" },
  { key: "todos", model: "todos", route: "/users/$1/todos", param: "id", list: true, query: { _limit: 1 } },
  { key: "owner", model: "owner", route: "/users/$1", param: "userId" },
  { key: "albums", model: "albums", route: "/users/$1/albums", param: "id", list: true, query: { _limit: 1 } },
  { key: "curator", model: "curator", route: "/users/$1", param: "userId" },
];

function makeTree(depth, index = 0) {
  if (depth === 0) return [];
  const step = cycle[index % cycle.length];
  const child = get(step.model, step.route, { params: [step.param], ...(step.at ? { at: step.at } : {}), query: step.query });
  child.includes = makeTree(depth - 1, index + 1);
  return [child];
}

function assertTree(value, depth) {
  let current = value;
  for (let index = 0; index < depth; index += 1) {
    const step = cycle[index % cycle.length];
    const child = current[step.key];
    assert.ok(child !== undefined, `level ${index + 1} has ${step.key}`);
    if (step.list) {
      assert.ok(Array.isArray(child), `level ${index + 1} keeps the list shape`);
      assert.equal(child.length, 1, `level ${index + 1} is bounded to one row`);
      current = child[0];
    } else {
      assert.ok(child && typeof child === "object", `level ${index + 1} returns a user`);
      current = child;
    }
    assert.equal(typeof current.id, "number", `level ${index + 1} preserves the ID`);
  }
}

// `data` is populated by the helper's before hook, so keep the deterministic
// fixture IDs here instead of reading it while this module is loading.
const roots = [1, 2, 3, 4, 5];

describe("deep nested JSONPlaceholder joins", () => {
  for (const rootId of roots) {
    for (const depth of [10, 11, 12]) {
      test(`user ${rootId} resolves a ${depth}-level cyclic tree`, async () => {
        const result = await including({
          list: [get("user", `/users/${rootId}`, { includes: makeTree(depth) })],
        });

        assert.equal(result.user.id, rootId);
        assertTree(result.user, depth);
        assert.equal(jp.requests.length, depth + 1);
      });
    }
  }
});
