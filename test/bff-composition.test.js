const assert = require("node:assert/strict");
const { test } = require("node:test");
const { including } = require("..");
const { HttpClient } = require("../dist/lib/http-client");

const read = (model, url, options = {}) => ({
  model,
  url,
  method: "GET",
  ...options,
});

const cms = "https://cms.example.test";
const main = "https://main.example.test";
const replaces = { CMS_SERVICE_URL: cms, MAIN_SERVICE_URL: main };

// data-order.controller.ts: CMS order -> CMS verification -> Main OTP.
for (const otpFailure of [false, true]) {
  test(`CMS orders keep their verification records when Main OTP ${otpFailure ? "fails" : "has a missing match"}`, async (t) => {
    const failure = { kind: "http", status: 503, message: "HTTP 503" };
    const request = t.mock.method(HttpClient.prototype, "request", async (url) => {
      switch (url) {
        case cms + "/data-orders":
          return { data: { total: 3, list: [{ code: "O1" }, { code: "O2" }, { code: "O3" }] } };
        case cms + "/data-verify-identities":
          return { data: { list: [{ dataId: "O2", otpId: "V2" }, { dataId: "O1", otpId: "V1" }] } };
        case main + "/otp":
          if (otpFailure) throw failure;
          return { data: { list: [{ _id: "V1", verified: true }] } };
        default:
          throw new Error(`Unexpected request: ${url}`);
      }
    });
    const errors = [];
    const { orders } = await including({
      replaces,
      onError: (error, { model }) => errors.push([error, model]),
      list: [read("orders", "CMS_SERVICE_URL/data-orders", {
        at: "data",
        includes: [read("verification", "CMS_SERVICE_URL/data-verify-identities", {
          at: "data.list", on: "list.code", foreign: "filter[dataId]", local: "dataId",
          query: { sort: { createdAt: -1 } },
          includes: [read("otp", "MAIN_SERVICE_URL/otp", {
            at: "data.list", on: "otpId", foreign: "identities", local: "_id",
            query: { sort: { createdAt: -1 } },
          })],
        })],
      })],
    });

    assert.deepEqual(request.mock.calls.map(({ arguments: [url, options] }) => [url, options.query]), [
      [cms + "/data-orders", undefined],
      [cms + "/data-verify-identities", { "filter[dataId]": ["O1", "O2", "O3"], sort: { createdAt: -1 } }],
      [main + "/otp", { identities: ["V2", "V1"], sort: { createdAt: -1 } }],
    ]);
    assert.deepEqual(orders, {
      total: 3,
      list: [
        { code: "O1", verification: { dataId: "O1", otpId: "V1", otp: otpFailure ? null : { _id: "V1", verified: true } } },
        { code: "O2", verification: { dataId: "O2", otpId: "V2", otp: null } },
        { code: "O3", verification: null },
      ],
    });
    assert.deepEqual(errors, otpFailure ? [[failure, "otp"]] : []);
  });
}

// data-consent-history.controller.ts: the same Main route serves two distinct joins.
test("CMS consent history joins Main users by ID and nested operators by user code", async (t) => {
  const request = t.mock.method(HttpClient.prototype, "request", async (url, { query }) => {
    if (url === cms + "/data-consent-history") {
      return { data: { list: [
        { createdUser: "U1", operators: [{ userCode: "A" }, { userCode: "B" }] },
        { createdUser: "U2", operators: [{ userCode: "B" }] },
      ] } };
    }
    if (url === main + "/users" && query["filter[_id]"]) {
      return { data: { list: [{ _id: "U2" }, { _id: "U1" }] } };
    }
    if (url === main + "/users" && query["filter[userCode]"]) {
      return { data: { list: [{ userCode: "B" }, { userCode: "A" }] } };
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  const { history } = await including({
    replaces,
    list: [read("history", "CMS_SERVICE_URL/data-consent-history", {
      at: "data",
      includes: [
        read("creator", "MAIN_SERVICE_URL/users", {
          at: "data.list", on: "list.createdUser", foreign: "filter[_id]", local: "_id",
        }),
        read("user", "MAIN_SERVICE_URL/users", {
          at: "data.list", on: "list.operators.userCode", foreign: "filter[userCode]", local: "userCode",
          query: { pagination: { page: 1, limit: "0" } },
        }),
      ],
    })],
  });

  assert.equal(request.mock.callCount(), 3);
  const queries = request.mock.calls
    .filter(({ arguments: [url] }) => url === main + "/users")
    .map(({ arguments: [, options] }) => options.query);
  assert.deepEqual(queries.find((query) => query["filter[_id]"]), { "filter[_id]": ["U1", "U2"] });
  assert.deepEqual(queries.find((query) => query["filter[userCode]"]), {
    "filter[userCode]": ["A", "B", "B"],
    pagination: { page: 1, limit: "0" },
  });
  assert.deepEqual(history.list, [
    { createdUser: "U1", creator: { _id: "U1" }, operators: [
      { userCode: "A", user: { userCode: "A" } }, { userCode: "B", user: { userCode: "B" } },
    ] },
    { createdUser: "U2", creator: { _id: "U2" }, operators: [{ userCode: "B", user: { userCode: "B" } }] },
  ]);
});

test("BFF batch chain preserves pagination and joins nested records by code", async (t) => {
  const routes = {
    "https://orders.example.test/orders": { data: {
      page: 2,
      total: 8,
      list: [{ quota: "Q1" }, { quota: "Q1" }, { quota: "Q2" }],
    } },
    "https://orders.example.test/farms": { data: { list: [{ quota: "Q1", ownerCode: "U1" }] } },
    "https://users.example.test/users": { data: { list: [{ code: "U1", titleId: 7 }] } },
    "https://catalog.example.test/titles": { data: { list: [{ code: "7", label: "Title" }] } },
  };
  const request = t.mock.method(HttpClient.prototype, "request", async (url) => routes[url]);

  const { orders } = await including({
    replaces: {
      ORDERS_API: "https://orders.example.test",
      USERS_API: "https://users.example.test",
      CATALOG_API: "https://catalog.example.test",
    },
    headers: { "x-request-id": "test-request" },
    list: [read("orders", "ORDERS_API/orders", {
      at: "data",
      query: { pagination: { page: 2 } },
      includes: [read("farm", "ORDERS_API/farms", {
        at: "data.list", on: "list.quota", foreign: "filter[quota]", local: "quota", duplicate: false,
        includes: [read("owner", "USERS_API/users", {
          at: "data.list", on: "ownerCode", foreign: "filter[code]", local: "code",
          includes: [read("title", "CATALOG_API/titles", {
            at: "data.list", on: "titleId", foreign: "filter[code_isInt]", local: "code",
          })],
        })],
      })],
    })],
  });

  assert.deepEqual(request.mock.calls.map(({ arguments: [url, options] }) => [url, options.query]), [
    ["https://orders.example.test/orders", { pagination: { page: 2 } }],
    ["https://orders.example.test/farms", { "filter[quota]": ["Q1", "Q2"] }],
    ["https://users.example.test/users", { "filter[code]": ["U1"] }],
    ["https://catalog.example.test/titles", { "filter[code_isInt]": [7] }],
  ]);
  for (const { arguments: [, options] } of request.mock.calls) {
    assert.equal(options.headers["x-request-id"], "test-request");
  }
  const farm = { quota: "Q1", ownerCode: "U1", owner: {
    code: "U1", titleId: 7, title: { code: "7", label: "Title" },
  } };
  assert.deepEqual(orders, {
    page: 2,
    total: 8,
    list: [{ quota: "Q1", farm }, { quota: "Q1", farm }, { quota: "Q2", farm: null }],
  });
});

test("BFF nested params use both fields from the same row and isolate a failed lookup", async (t) => {
  const base = "https://bank.example.test";
  const rows = [
    { previous: { bankCode: "A", branchCode: 0 } },
    { previous: { bankCode: "A", branchCode: 8 } },
    { previous: { bankCode: "B", branchCode: null } },
  ];
  const failure = { kind: "http", status: 404 };
  const request = t.mock.method(HttpClient.prototype, "request", async (url) => {
    if (url === base + "/records") return { data: { list: rows } };
    if (url === base + "/branch/A/0") return { data: { label: "Main" } };
    throw failure;
  });
  const errors = [];
  const { records } = await including({
    onError: (error, { model }) => errors.push([error, model]),
    list: [read("records", base + "/records", {
      at: "data",
      includes: [read("branch", base + "/branch/$1/$2", {
        params: ["list.previous.bankCode", "list.previous.branchCode"],
        query: { mode: "one" },
        at: "data",
        default: null,
      })],
    })],
  });

  assert.deepEqual(request.mock.calls.slice(1).map(({ arguments: [url, options] }) => [url, options.query]), [
    [base + "/branch/A/0", { mode: "one" }],
    [base + "/branch/A/8", { mode: "one" }],
  ]);
  assert.deepEqual(records.list.map(({ previous }) => previous.branch), [{ label: "Main" }, null, null]);
  assert.deepEqual(errors, [[failure, "branch"]]);
});

test("BFF each lookup sends a scalar bracketed filter alongside nested query options", async (t) => {
  const base = "https://catalog.example.test";
  const request = t.mock.method(HttpClient.prototype, "request", async (url, { query }) => {
    if (url === base + "/records") return { data: { list: [{ code: "A" }, { code: "B" }] } };
    return { data: { list: [{ code: query["filter[sources.code]"] }] } };
  });
  const { records } = await including({
    list: [read("records", base + "/records", {
      at: "data",
      includes: [read("sources", base + "/sources", {
        at: "data.list",
        on: "list.code",
        foreign: "filter[sources.code]",
        each: true,
        query: { pagination: { page: 1, limit: 10 }, filter: { status: "active" } },
      })],
    })],
  });

  assert.deepEqual(request.mock.calls.slice(1).map(({ arguments: [, options] }) => options.query), [
    { "filter[sources.code]": "A", pagination: { page: 1, limit: 10 }, filter: { status: "active" } },
    { "filter[sources.code]": "B", pagination: { page: 1, limit: 10 }, filter: { status: "active" } },
  ]);
  assert.deepEqual(records.list, [
    { code: "A", sources: [{ code: "A" }] },
    { code: "B", sources: [{ code: "B" }] },
  ]);
});
