// Offline CPU benchmark. Optional argument: path to a second built dist/ directory.
const assert = require("node:assert/strict");
const path = require("node:path");
const { performance } = require("node:perf_hooks");

function load(dir) {
  const { combining, including } = require(dir);
  const { HttpClient } = require(path.join(dir, "lib/http-client"));
  let calls = 0;
  let respond;
  // จำลอง HTTP เพื่อวัดเวลาประมวลผลของไลบรารีโดยตัดความผันผวนของเครือข่ายออก
  HttpClient.prototype.request = async (_, options, model) => {
    calls++;
    return respond(model, options.query);
  };
  return async (fixture) => {
    calls = 0;
    respond = fixture.respond;
    const start = performance.now();
    const result = fixture.list
      ? await including({ list: fixture.list })
      : await combining(fixture.input, { includes: fixture.includes });
    const duration = performance.now() - start;
    assert.equal(calls, fixture.calls);
    return { result, duration };
  };
}

const join = (model, on, options) => ({
  model, on, method: "GET", url: "https://example.invalid/" + model,
  local: "id", foreign: "id", ...options,
});

function fixture(kind, n) {
  const rows = Array.from({ length: n }, (_, i) => ({ id: i + 1, note: "d" }));
  const upstream = rows.map(({ id }) => ({ id, name: "Name " + id })).reverse();
  const simple = { input: rows, includes: [join("user", "id")], respond: () => upstream, calls: 1 };
  switch (kind) {
    case "scalar": return simple;
    case "each": return {
      input: rows, includes: [join("user", "id", { each: true })],
      respond: (_, query) => ({ id: query.id }), calls: n,
    };
    case "mixed": return {
      input: { personTypeIds: [1, 2, 3], positionId: 123, favorites: rows },
      includes: [join("personTypes", "personTypeIds"), join("position", "positionId"), join("favorite", "favorites.id")],
      respond: model => model === "personTypes" ? [{ id: 3 }, { id: 2 }, { id: 1 }]
        : model === "position" ? [{ id: 123 }] : upstream,
      calls: 3,
    };
    case "nested": {
      const users = upstream.map(row => ({ ...row, deptId: row.id }));
      return { input: rows, includes: [join("user", "id", { includes: [join("dept", "deptId")] })],
        respond: model => model === "user" ? users : upstream, calls: 2 };
    }
    case "leaf": return { list: [join("root", undefined)], respond: () => upstream, calls: 1 };
    case "duplicate": return {
      input: { ids: rows.map(row => row.id).concat(rows.map(row => row.id)) },
      includes: [join("users", "ids", { duplicate: false })],
      respond: (_, query) => {
        assert.equal(query.id.length, n);
        return upstream;
      }, calls: 1,
    };
  }
}

async function main() {
  const builds = { current: load(path.resolve(__dirname, "../dist")) };
  if (process.argv[2]) builds.baseline = load(path.resolve(process.argv[2]));
  console.log(process.version, "ms, 3 warmups + 11 samples per build, HTTP stub");
  console.log("scenario rows calls build p50 p95");
  for (const [kind, sizes] of Object.entries({
    scalar: [100, 1000, 3000], mixed: [3000], each: [1000, 2000],
    nested: [1000], duplicate: [3000], leaf: [10000],
  })) {
    for (const n of sizes) {
      const sample = fixture(kind, n);
      const expected = (await (builds.baseline || builds.current)(sample)).result;
      const times = { current: [], baseline: [] };
      const order = Object.keys(builds);
      // สลับลำดับเวอร์ชันที่รันก่อนในแต่ละรอบ และข้ามผลจับเวลา 3 รอบแรกเพื่อวอร์มเครื่อง
      for (let i = 0; i < 14; i++) {
        for (const name of order.reverse()) {
          const { result, duration } = await builds[name](sample);
          assert.deepEqual(result, expected);
          if (i >= 3) times[name].push(duration);
        }
      }
      for (const name of order) {
        const values = times[name].sort((a, b) => a - b);
        console.log(kind, n, sample.calls, name, values[5].toFixed(3), values[10].toFixed(3));
      }
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
