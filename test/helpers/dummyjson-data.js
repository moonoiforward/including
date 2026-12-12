// DummyJSON fixtures plus small helpers for computing expected results.
const path = require("node:path");

const DIR = path.join(__dirname, "..", "fixtures", "dummyjson");
const load = (name) => require(path.join(DIR, `${name}.json`));

const db = {
  users: load("users"),
  posts: load("posts"),
  comments: load("comments"),
  products: load("products"),
  carts: load("carts"),
  todos: load("todos"),
  recipes: load("recipes"),
  postTags: load("post-tags"),
  productCategories: load("product-categories"),
};

const byId = (rows) => new Map(rows.map((row) => [row.id, row]));
const groupBy = (rows, key) => {
  const groups = new Map();
  for (const row of rows) {
    const value = get(row, key);
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value).push(row);
  }
  return groups;
};

const index = {
  user: byId(db.users),
  post: byId(db.posts),
  comment: byId(db.comments),
  product: byId(db.products),
  cart: byId(db.carts),
  todo: byId(db.todos),
  recipe: byId(db.recipes),
  userByEmail: new Map(db.users.map((user) => [user.email, user])),
  tagBySlug: new Map(db.postTags.map((tag) => [tag.slug, tag])),
  postsByUser: groupBy(db.posts, "userId"),
  commentsByPost: groupBy(db.comments, "postId"),
  cartsByUser: groupBy(db.carts, "userId"),
  todosByUser: groupBy(db.todos, "userId"),
  recipesByUser: groupBy(db.recipes, "userId"),
  productsByCategory: groupBy(db.products, "category"),
};

/** Read a dot path. */
function get(value, dotPath) {
  return dotPath.split(".").reduce((node, key) => (node == null ? undefined : node[key]), value);
}

/** Keep only these top-level fields, in DummyJSON's `select` order (id first). */
function select(row, fields) {
  const out = { id: row.id };
  for (const field of fields) {
    if (field in row) out[field] = row[field];
  }
  return out;
}

/** Keep only these top-level fields, in the row's own order. */
function pick(row, fields) {
  const out = {};
  for (const key of Object.keys(row)) {
    if (fields.includes(key)) out[key] = row[key];
  }
  return out;
}

/** Drop these top-level fields. */
function omit(row, fields) {
  const out = {};
  for (const key of Object.keys(row)) {
    if (!fields.includes(key)) out[key] = row[key];
  }
  return out;
}

/** Deep copy, so expected values never share objects with fixtures. */
const clone = (value) => JSON.parse(JSON.stringify(value));

/** Ids spread across a collection: all ids offline, a sample against the live API. */
function sampleIds(rows, { live, every = 1, liveEvery = 25 }) {
  const step = live ? liveEvery : every;
  return rows.filter((_, i) => i % step === 0).map((row) => row.id);
}

module.exports = { db, index, get, select, pick, omit, clone, sampleIds };
