// Keeps examples/microservices-bff (shown in the README) working.
const assert = require("node:assert/strict");
const { after, before, describe, test } = require("node:test");
const { startAll } = require("../examples/microservices-bff/services");

const names = ["master", "user", "cart", "order"];
const hits = [];
let servers;
let getCustomerOverview;

before(async () => {
  servers = await startAll({
    log: false,
    ports: Object.fromEntries(names.map((name) => [name, 0])),
    onRequest: (name, req) => hits.push({ name, url: decodeURIComponent(req.url), id: req.headers["x-request-id"] }),
  });
  names.forEach((name, i) => {
    process.env[`${name.toUpperCase()}_SERVICE_URL`] = `http://localhost:${servers[i].address().port}`;
  });
  ({ getCustomerOverview } = require("../examples/microservices-bff/bff"));
});
after(() => servers.forEach((server) => server.listening && server.close()));

const headers = { authorization: "Bearer test", "x-request-id": "req-1" };

describe("microservices BFF example", () => {
  test("builds the customer screen from four services in 15 requests", async () => {
    hits.length = 0;
    const { customer, cart, orders } = await getCustomerOverview(1, { headers });
    assert.deepEqual(customer.province, { code: "50", name: "Chiang Mai" });
    assert.deepEqual(cart.items.map((item) => item.product.name), ["Coconut milk 1 L", "Palm sugar 500 g"]);
    assert.deepEqual(orders.map((order) => order.status.label), ["Delivered", "Shipped", "Paid"]);
    assert.deepEqual(orders.map((order) => order.items.map((item) => item.product.code)), [["P-100", "P-200"], ["P-100"], ["P-300"]]);
    assert.deepEqual(orders.map((order) => order.shipment.map((s) => s.carrier)), [["Thailand Post"], ["Kerry Express"], []]);

    const count = (name) => hits.filter((hit) => hit.name === name).length;
    assert.deepEqual(names.map(count), [6, 1, 1, 7]);
    assert.ok(hits.every((hit) => hit.id === "req-1"), "every service gets the request id");
    assert.ok(hits.some((hit) => hit.url === "/products?code[]=P-300&code[]=P-400"), "cart lines share one product request");
  });

  // Runs last: it stops the order service.
  test("a failing service leaves the rest of the screen", async () => {
    await new Promise((resolve) => servers[3].close(resolve));
    const result = await getCustomerOverview(1, { headers });
    assert.equal(result.customer.name, "Somchai Jaidee");
    assert.equal(result.cart.items.length, 2);
    assert.equal(result.orders.isError, true);
  });
});
