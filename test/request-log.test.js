// The `log` option: one JSON file per call with the order and timing of every request.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { after, before, test } = require("node:test");
const { including, combining, IncludingConfigError } = require("..");

let server;
let base;
before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/slow") return setTimeout(() => res.end("{}"), 300);
    if (url.pathname === "/missing") { res.statusCode = 404; return res.end("no"); }
    if (url.pathname === "/posts") return res.end(JSON.stringify([{ id: 1, userId: 7 }, { id: 2, userId: 8 }]));
    const user = url.pathname.match(/^\/users\/(\d+)$/);
    if (user) return res.end(JSON.stringify({ id: Number(user[1]) }));
    res.end(JSON.stringify({ path: url.pathname }));
  });
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "including-log-"));
const readOnlyLog = (dir) => {
  const files = fs.readdirSync(dir);
  assert.equal(files.length, 1, `expected one log file, got ${files}`);
  return { file: files[0], log: JSON.parse(fs.readFileSync(path.join(dir, files[0]), "utf8")) };
};

test("log: dir writes the requests in the order they were sent", async () => {
  const dir = tempDir();
  await including({
    log: dir,
    headers: { authorization: "Bearer header-secret" },
    list: [{
      model: "posts",
      method: "GET",
      url: `${base}/posts`,
      query: { page: 1 },
      includes: [{ model: "author", method: "GET", url: `${base}/users/$1`, params: ["userId"] }],
    }],
  });
  const { file, log } = readOnlyLog(dir);
  assert.match(file, /^\d{4}-\d{2}-\d{2}T.*_including_.*\.json$/);
  assert.equal(log.call, "including");
  assert.equal(log.requestCount, 3);
  assert.deepEqual(log.requests.map((r) => [r.seq, r.model, r.url, r.status, r.ok]), [
    [1, "posts", `${base}/posts?page=1`, 200, true],
    [2, "author", `${base}/users/7`, 200, true],
    [3, "author", `${base}/users/8`, 200, true],
  ]);
  for (const r of log.requests) {
    assert.equal(r.method, "GET");
    assert.ok(r.startMs >= 0 && r.durationMs >= 0);
  }
  assert.ok(log.requests[1].startMs >= log.requests[0].startMs + log.requests[0].durationMs - 1, "children start after the parent");
  assert.doesNotMatch(JSON.stringify(log), /header-secret/, "headers are not logged");
});

test("a relative log path is relative to the working directory", async (t) => {
  const cwd = process.cwd();
  const dir = tempDir();
  process.chdir(dir);
  t.after(() => process.chdir(cwd));
  await including({ log: "./logs", list: [{ model: "one", method: "GET", url: `${base}/one` }] });
  assert.equal(readOnlyLog(path.join(dir, "logs")).log.requestCount, 1);
});

test("no file is written when log is missing, empty or null", async (t) => {
  const cwd = process.cwd();
  const dir = tempDir();
  process.chdir(dir);
  t.after(() => process.chdir(cwd));
  const list = [{ model: "one", method: "GET", url: `${base}/one` }];
  await including({ list });
  await including({ log: "", list });
  await including({ log: undefined, list });
  await including({ log: null, list });
  await combining([{ id: 1 }], { log: "", includes: [{ model: "u", method: "GET", url: `${base}/users/$1`, params: ["id"] }] });
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("combining logs too, with call: combining", async () => {
  const dir = tempDir();
  await combining([{ userId: 1 }], { log: dir, includes: [{ model: "user", method: "GET", url: `${base}/users/$1`, params: ["userId"] }] });
  const { file, log } = readOnlyLog(dir);
  assert.match(file, /_combining_/);
  assert.equal(log.call, "combining");
  assert.deepEqual(log.requests.map((r) => r.url), [`${base}/users/1`]);
});

test("failed requests record their kind, status and code", async () => {
  const dir = tempDir();
  await including({
    log: dir,
    list: [
      { model: "missing", method: "GET", url: `${base}/missing` },
      { model: "slow", method: "GET", url: `${base}/slow`, timeout: 50 },
      { model: "down", method: "GET", url: "http://localhost:1/x" },
    ],
  });
  const byModel = Object.fromEntries(readOnlyLog(dir).log.requests.map((r) => [r.model, r]));
  assert.deepEqual([byModel.missing.ok, byModel.missing.kind, byModel.missing.status], [false, "http", 404]);
  assert.deepEqual([byModel.slow.ok, byModel.slow.kind, byModel.slow.code], [false, "timeout", "ETIMEDOUT"]);
  assert.deepEqual([byModel.down.ok, byModel.down.kind, byModel.down.code], [false, "network", "ECONNREFUSED"]);
});

test("a cancelled call still writes its log", async () => {
  const dir = tempDir();
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 30);
  await assert.rejects(including({ log: dir, signal: controller.signal, list: [{ model: "slow", method: "GET", url: `${base}/slow` }] }));
  const [entry] = readOnlyLog(dir).log.requests;
  assert.deepEqual([entry.model, entry.ok, entry.kind], ["slow", false, "cancelled"]);
});

test("a log that cannot be written does not change the result", async () => {
  const dir = tempDir();
  const blocker = path.join(dir, "not-a-dir");
  fs.writeFileSync(blocker, "");
  const result = await including({ log: blocker, list: [{ model: "one", method: "GET", url: `${base}/one` }] });
  assert.deepEqual(result, { one: { path: "/one" } });
});

test("a log that is not a string is a config error", async () => {
  for (const log of [true, { dir: "./logs" }, 1]) {
    await assert.rejects(including({ log, list: [] }), (error) =>
      error instanceof IncludingConfigError && error.issues[0].path === "log", JSON.stringify(log));
  }
});

test("an explicitly accepted HTTP 404 is logged as successful with its original status", async () => {
  const dir = tempDir();
  const data = await including({ log: dir, list: [
    { model: "optional", method: "GET", url: base + "/missing", acceptStatusCodes: [404] },
  ] });
  assert.equal(data.optional, "no");
  const { log } = readOnlyLog(dir);
  assert.equal(log.requests[0].ok, true);
  assert.equal(log.requests[0].status, 404);
  assert.equal(log.requests[0].kind, undefined);
});

test("list buildError replaces the result without hiding the HTTP failure in the log", async () => {
  const dir = tempDir();
  const data = await including({ log: dir, list: [
    { model: "orders", method: "GET", url: base + "/missing", buildError: () => [] },
  ] });
  assert.deepEqual(data, { orders: [] });
  const { log } = readOnlyLog(dir);
  assert.equal(log.requests[0].ok, false);
  assert.equal(log.requests[0].status, 404);
  assert.equal(log.requests[0].kind, "http");
});
