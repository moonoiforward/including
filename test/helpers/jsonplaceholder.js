// Shared setup for the JSONPlaceholder suites in test/jsonplaceholder.
//
// These suites always call https://jsonplaceholder.typicode.com. Unlike
// DummyJSON, it filters a list by several values (`/users?id[]=1&id[]=3`), so
// batched joins fetch exactly the rows they need.
//
// - Expected data is read from the API itself (with the global fetch, which
//   is not recorded) before the tests run.
// - Every request the library sends through node-fetch is recorded in
//   `requests`, cleared before each test.
const { before, beforeEach } = require("node:test");
const nodeFetch = require("node-fetch");

const API = "https://jsonplaceholder.typicode.com";
const RESOURCES = ["users", "posts", "comments", "albums", "photos", "todos"];

const requests = [];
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
  requests.push({
    method: (options.method || "GET").toUpperCase(),
    path: target.pathname,
    search: decodeURIComponent(target.search),
    query: target.searchParams,
    headers,
    body: body === "" ? undefined : body,
  });
  return realFetch(url, options);
};

const data = {};

/** Load every resource once per test file, and clear `requests` per test. */
function useJsonPlaceholder() {
  before(async () => {
    await Promise.all(
      RESOURCES.map(async (name) => {
        const response = await fetch(`${API}/${name}`);
        if (!response.ok) throw new Error(`GET ${API}/${name}: ${response.status}`);
        data[name] = await response.json();
      })
    );
  });
  beforeEach(() => {
    requests.length = 0;
  });
  return { api: API, data, requests };
}

const byId = (name, id) => data[name].find((row) => row.id === id) ?? null;
const where = (name, field, value) => data[name].filter((row) => row[field] === value);
const unique = (values) => [...new Set(values)];
const ascending = (values) => [...values].sort((a, b) => a - b);
const pick = (row, fields) =>
  row == null ? null : Object.fromEntries(fields.filter((f) => f in row).map((f) => [f, row[f]]));

const sentTo = (path) => requests.filter((r) => r.path === path);
const sentIds = (request, name = "id[]") => request.query.getAll(name).map(Number);

/** A batched include from `on` in the parent to `id` of /<resource>. */
const batch = (model, resource, on, extra = {}) => ({
  model,
  method: "GET",
  url: `${API}/${resource}`,
  on,
  foreign: "id",
  local: "id",
  duplicate: false,
  ...extra,
});

/** A GET entry. */
const get = (model, path, extra = {}) => ({ model, method: "GET", url: `${API}${path}`, ...extra });

module.exports = {
  API,
  data,
  requests,
  useJsonPlaceholder,
  byId,
  where,
  unique,
  ascending,
  pick,
  sentTo,
  sentIds,
  batch,
  get,
};
