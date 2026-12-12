#!/usr/bin/env node
// Download the DummyJSON collections used by the tests into
// test/fixtures/dummyjson. Run it again only to refresh the snapshot:
//
//   node scripts/update-dummyjson-fixtures.js
//
// The tests serve this snapshot from a local server (the default, offline)
// and compare against it, also when run against the real API with
// DUMMYJSON_ONLINE=1.
const fs = require("node:fs/promises");
const path = require("node:path");

const API = "https://dummyjson.com";
const OUT = path.join(__dirname, "..", "test", "fixtures", "dummyjson");

// Collections: GET /<name>?limit=0 returns { <name>: [...], total, skip, limit }.
const COLLECTIONS = ["users", "posts", "comments", "products", "carts", "todos", "recipes"];
// Lookup lists returned as plain arrays.
const LISTS = {
  "post-tags": "/posts/tags",
  "product-categories": "/products/categories",
};

async function getJson(route) {
  const response = await fetch(API + route);
  if (!response.ok) {
    throw new Error(`GET ${route} failed with ${response.status}`);
  }
  return response.json();
}

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  for (const name of COLLECTIONS) {
    const body = await getJson(`/${name}?limit=0`);
    const rows = body[name];
    if (!Array.isArray(rows) || rows.length !== body.total) {
      throw new Error(`/${name}: expected ${body.total} rows, got ${rows && rows.length}`);
    }
    await fs.writeFile(path.join(OUT, `${name}.json`), JSON.stringify(rows) + "\n");
    console.log(`${name}: ${rows.length}`);
  }
  for (const [name, route] of Object.entries(LISTS)) {
    const rows = await getJson(route);
    await fs.writeFile(path.join(OUT, `${name}.json`), JSON.stringify(rows) + "\n");
    console.log(`${name}: ${rows.length}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
