// The DummyJSON suites run in one of two modes:
//
// - offline (default): against a local server that answers like
//   https://dummyjson.com from the fixtures in test/fixtures/dummyjson. No
//   network, every row covered, load tests included.
// - online (DUMMYJSON_ONLINE=1): against the real https://dummyjson.com, on a
//   sample of the data, paced to its rate limit, load tests skipped.
//
// Every request the library sends goes through node-fetch, which is wrapped
// here so tests can inspect what was sent (`dj.requests`) in either mode.
const http = require("node:http");
const { before, after, beforeEach } = require("node:test");
const nodeFetch = require("node-fetch");
const { db, index, get, clone } = require("./dummyjson-data");

const LIVE = process.env.DUMMYJSON_ONLINE === "1";
const LIVE_API = "https://dummyjson.com";

const SINGULAR = {
  users: "User",
  posts: "Post",
  comments: "Comment",
  products: "Product",
  carts: "Cart",
  todos: "Todo",
  recipes: "Recipe",
};

// Fields that /<name>/search?q= matches, case-insensitively, as observed on
// the real API. /posts/search is left out: the real API matches it against
// text that differs from the posts it serves.
const SEARCH_FIELDS = {
  users: ["firstName", "lastName", "username", "email"],
  products: ["title", "description"],
  recipes: ["name"],
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Parse limit/skip/select/sortBy/order and return the list envelope. */
function listResponse(name, rows, query) {
  const limitText = query.get("limit");
  const skipText = query.get("skip");
  const limit = limitText == null ? 30 : Number(limitText);
  const skip = skipText == null ? 0 : Number(skipText);
  if (!Number.isInteger(limit) || limit < 0) {
    throw new HttpError(400, "Invalid 'limit' - should be a positive number");
  }
  if (!Number.isInteger(skip) || skip < 0) {
    throw new HttpError(400, "Invalid 'skip' - should be a positive number");
  }

  let items = rows.slice();
  const sortBy = query.get("sortBy");
  if (sortBy) {
    const direction = query.get("order") === "desc" ? -1 : 1;
    items.sort((a, b) => {
      const x = get(a, sortBy);
      const y = get(b, sortBy);
      return x < y ? -direction : x > y ? direction : 0;
    });
  }
  items = items.slice(skip, limit === 0 ? undefined : skip + limit);
  items = items.map((row) => selectFields(row, query));
  return { [name]: items, total: rows.length, skip, limit: items.length };
}

/** `select=a,b` keeps id plus the listed top-level fields. */
function selectFields(row, query) {
  const select = query.get("select");
  if (!select) return clone(row);
  const out = { id: row.id };
  for (const field of select.split(",").map((f) => f.trim())) {
    if (field && field in row) out[field] = clone(row[field]);
  }
  return out;
}

function findById(name, idText) {
  const id = Number(idText);
  if (!/^-?\d+$/.test(idText)) {
    throw new HttpError(400, `Invalid ${SINGULAR[name].toLowerCase()} id '${idText}'`);
  }
  const row = db[name].find((item) => item.id === id);
  if (!row) {
    throw new HttpError(404, `${SINGULAR[name]} with id '${idText}' not found`);
  }
  return row;
}

function requireUser(idText) {
  return findById("users", idText);
}

function addCart(body) {
  const products = (body.products || []).map(({ id, quantity }) => {
    const product = index.product.get(Number(id));
    if (!product) throw new HttpError(404, `Product with id '${id}' not found`);
    const total = Math.round(product.price * quantity * 100) / 100;
    return {
      id: product.id,
      title: product.title,
      price: product.price,
      quantity,
      total,
      discountPercentage: product.discountPercentage,
      discountedPrice: Math.round(total * (1 - product.discountPercentage / 100)),
      thumbnail: product.thumbnail,
    };
  });
  const round = (n) => Math.round(n * 100) / 100;
  return {
    id: db.carts.length + 1,
    products,
    total: round(products.reduce((sum, p) => sum + p.total, 0)),
    discountedTotal: round(products.reduce((sum, p) => sum + p.discountedPrice, 0)),
    userId: body.userId,
    totalProducts: products.length,
    totalQuantity: products.reduce((sum, p) => sum + p.quantity, 0),
  };
}

/** Route one request. Returns [status, body]; body undefined means empty. */
function route(method, pathname, query, body) {
  const parts = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const [name, second, third] = parts;

  if (name === "test") return [200, { status: "ok", method }];

  if (name === "http") {
    const status = Number(second);
    if (status === 204) return [204, undefined];
    if (status >= 200 && status < 300) {
      return [status, { status, message: third ?? http.STATUS_CODES[status] }];
    }
    const message = third ?? http.STATUS_CODES[status];
    return [status, { status, title: message, type: "about:blank", detail: message, message }];
  }

  if (!SINGULAR[name]) return null;
  const rows = db[name];

  if (method === "POST" && second === "add" && parts.length === 2) {
    if (name === "carts") return [201, addCart(body || {})];
    if (name === "posts" && body?.userId == null) throw new HttpError(400, "User id is required");
    return [201, { id: rows.length + 1, ...body }];
  }

  if (method !== "GET") {
    if (parts.length !== 2) return null;
    const row = findById(name, second);
    if (method === "DELETE") {
      return [200, { ...clone(row), isDeleted: true, deletedOn: new Date().toISOString() }];
    }
    if (method === "PUT" || method === "PATCH") {
      return [200, { ...clone(row), ...body, id: row.id }];
    }
    return null;
  }

  if (parts.length === 1) return [200, listResponse(name, rows, query)];

  if (parts.length === 2) {
    if (second === "search" && SEARCH_FIELDS[name]) {
      const q = (query.get("q") ?? "").toLowerCase();
      const matches = rows.filter((row) =>
        SEARCH_FIELDS[name].some((field) => String(row[field] ?? "").toLowerCase().includes(q))
      );
      return [200, listResponse(name, matches, query)];
    }
    if (name === "recipes" && second === "tags") {
      const tags = [];
      for (const recipe of rows) for (const tag of recipe.tags) if (!tags.includes(tag)) tags.push(tag);
      return [200, tags];
    }
    if (second === "filter") {
      const key = query.get("key") ?? "";
      const value = query.get("value") ?? "";
      const matches = rows.filter((row) => String(get(row, key)) === value);
      return [200, listResponse(name, matches, query)];
    }
    if (name === "posts" && second === "tags") return [200, clone(db.postTags)];
    if (name === "posts" && second === "tag-list") return [200, db.postTags.map((t) => t.slug)];
    if (name === "products" && second === "categories") return [200, clone(db.productCategories)];
    if (name === "products" && second === "category-list") {
      return [200, db.productCategories.map((c) => c.slug)];
    }
    return [200, selectFields(findById(name, second), query)];
  }

  if (parts.length === 3) {
    // /posts/user/5, /carts/user/5, /todos/user/5, /comments/post/1
    if (second === "user" && ["posts", "carts", "todos"].includes(name)) {
      requireUser(third);
      return [200, listResponse(name, rows.filter((r) => r.userId === Number(third)), query)];
    }
    if (name === "comments" && second === "post") {
      findById("posts", third);
      return [200, listResponse(name, rows.filter((r) => r.postId === Number(third)), query)];
    }
    // /users/5/posts, /users/5/carts, /users/5/todos
    if (name === "users" && ["posts", "carts", "todos"].includes(third)) {
      const user = findById("users", second);
      // DummyJSON ignores `select` on /users/:id/carts (but not on /carts/user/:id).
      const options = new URLSearchParams(query);
      if (third === "carts") options.delete("select");
      return [200, listResponse(third, db[third].filter((r) => r.userId === user.id), options)];
    }
    if (name === "posts" && second === "tag") {
      return [200, listResponse(name, rows.filter((r) => r.tags.includes(third)), query)];
    }
    if (name === "products" && second === "category") {
      return [200, listResponse(name, rows.filter((r) => r.category === third), query)];
    }
    if (name === "recipes" && second === "tag") {
      return [200, listResponse(name, rows.filter((r) => r.tags.includes(third)), query)];
    }
    if (name === "recipes" && second === "meal-type") {
      const wanted = third.toLowerCase();
      const found = rows.filter((r) => r.mealType.some((m) => m.toLowerCase() === wanted));
      return [200, listResponse(name, found, query)];
    }
  }
  return null;
}

const NOT_FOUND_PAGE =
  "<!DOCTYPE html>\n<html lang=\"en\">\n<head><title>Page not found — DummyJSON</title></head>\n" +
  "<body><h1>404</h1></body>\n</html>\n";

function createServer() {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const url = new URL(req.url, "http://localhost");
    let body;
    try {
      body = raw ? JSON.parse(raw) : undefined;
    } catch {
      body = raw;
    }
    requests.push({
      method: req.method,
      path: url.pathname,
      search: url.search,
      query: url.searchParams,
      headers: req.headers,
      body,
    });

    const delay = Number(url.searchParams.get("delay") || 0);
    if (delay > 0) await sleep(Math.min(delay, 5000));

    let status;
    let payload;
    try {
      const result = route(req.method, url.pathname, url.searchParams, body);
      if (!result) {
        res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
        res.end(NOT_FOUND_PAGE);
        return;
      }
      [status, payload] = result;
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      [status, payload] = [error.status, { message: error.message }];
    }
    if (payload === undefined) {
      res.writeHead(status);
      res.end();
      return;
    }
    res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(payload));
  });
  return { server, requests };
}

// Record every request the library sends. The library calls
// `require("node-fetch").default` at request time, so replacing it here
// catches every call, to any host.
const sentRequests = [];
const realFetch = nodeFetch.default;
nodeFetch.default = function recordingFetch(url, options = {}) {
  const target = new URL(String(url));
  const headers = {};
  new nodeFetch.Headers(options.headers || {}).forEach((value, name) => {
    headers[name] = value;
  });
  let body = options.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      // keep the text
    }
  }
  sentRequests.push({
    method: (options.method || "GET").toUpperCase(),
    path: target.pathname,
    search: target.search,
    query: target.searchParams,
    headers,
    body: body === "" ? undefined : body,
  });
  return LIVE ? fetchWithinRateLimit(url, options) : realFetch(url, options);
};

// dummyjson.com allows 100 requests per 10-second window per client, and
// says how many are left in `x-ratelimit-remaining` and when the window
// resets in `x-ratelimit-reset` (epoch seconds). The test files run in
// parallel processes that share that limit, so before each request a process
// checks the last numbers it saw and, when few requests are left, waits for
// the reset. The server counts for every process, so they slow down together.
// A local cap (LOCAL_BUDGET in any 10 seconds) stops one process from sending
// a large burst before its first answer arrives.
const WINDOW_MS = 10_000;
const LOCAL_BUDGET = 40;
const RESERVE = 15;
const rate = { remaining: Infinity, resetAt: 0 };
const sentAt = [];
let queue = Promise.resolve();
function takeSlot() {
  const slot = queue.then(async () => {
    for (;;) {
      const now = Date.now();
      if (rate.remaining <= RESERVE && now < rate.resetAt) {
        await sleep(rate.resetAt - now + 50 + Math.random() * 200);
        rate.remaining = Infinity;
        continue;
      }
      while (sentAt.length && now - sentAt[0] >= WINDOW_MS) sentAt.shift();
      if (sentAt.length < LOCAL_BUDGET) {
        sentAt.push(now);
        rate.remaining -= 1;
        return;
      }
      await sleep(WINDOW_MS - (now - sentAt[0]) + 25);
    }
  });
  queue = slot.catch(() => {});
  return slot;
}

function noteRateLimit(response) {
  const remaining = Number(response.headers.get("x-ratelimit-remaining"));
  const reset = Number(response.headers.get("x-ratelimit-reset"));
  if (Number.isFinite(remaining) && response.headers.has("x-ratelimit-remaining")) rate.remaining = remaining;
  if (reset > 0) rate.resetAt = reset * 1000;
}

// If a 429 still comes back (another client on the same address, say), wait
// for the window to reset and send the same request again. The library only
// ever sees the final answer.
async function fetchWithinRateLimit(url, options, attempt = 1) {
  await takeSlot();
  const response = await realFetch(url, options);
  noteRateLimit(response);
  if (response.status !== 429 || attempt > 20) return response;
  // A rate-limit 429 says "request limit exceeded". /http/429 (a test route)
  // answers 429 with its own message and must reach the library as it is.
  const text = await response.clone().text();
  if (!/request limit exceeded/i.test(text) && response.headers.get("x-ratelimit-remaining") !== "0") {
    return response;
  }
  const retryAfter = Number(response.headers.get("retry-after"));
  const reset = Number(response.headers.get("x-ratelimit-reset"));
  let wait = 1000;
  if (retryAfter > 0) wait = retryAfter * 1000;
  else if (reset > 0) wait = reset * 1000 - Date.now();
  await sleep(Math.min(Math.max(wait, 250), 10000) + Math.random() * 250);
  return fetchWithinRateLimit(url, options, attempt + 1);
}

/**
 * Register before/after hooks for one test file and return a handle:
 * - `api`: base URL to call (https://dummyjson.com, or the local server offline)
 * - `requests`: requests the library sent since the current test began
 * - `live`: true against the real API
 * - `offline`: kept for older tests; it no longer skips anything
 * - `localOnly`: pass as test options to skip a test that would flood the
 *   real API (load tests); it runs offline only
 * - `pace()`: await before a request sent with the global fetch
 */
function useDummyJson() {
  const handle = {
    live: LIVE,
    api: LIVE_API,
    requests: sentRequests,
    offline: {},
    localOnly: LIVE ? { skip: "sends hundreds of requests at once; runs offline only" } : {},
    // Await before a request sent without the library (global fetch), so it
    // counts against the same rate-limit budget.
    pace: LIVE ? takeSlot : async () => {},
  };
  beforeEach(() => {
    sentRequests.length = 0;
  });
  if (LIVE) return handle;

  let instance;
  before(async () => {
    instance = createServer();
    await new Promise((resolve) => instance.server.listen(0, "127.0.0.1", resolve));
    handle.api = `http://127.0.0.1:${instance.server.address().port}`;
  });
  after(async () => {
    instance.server.closeAllConnections?.();
    await new Promise((resolve) => instance.server.close(resolve));
  });
  return handle;
}

/** A URL on a port nothing listens on, for connection failures. */
async function closedPortUrl() {
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return `http://127.0.0.1:${port}`;
}

module.exports = { useDummyJson, closedPortUrl, createServer };
