// Four small internal services with in-memory data, for the BFF example.
// Run: node services.js
const http = require("node:http");

const MASTER = {
  provinces: [
    { code: "10", name: "Bangkok" },
    { code: "50", name: "Chiang Mai" },
    { code: "83", name: "Phuket" },
  ],
  products: [
    { code: "P-100", name: "Jasmine rice 5 kg", price: 245, unit: "bag" },
    { code: "P-200", name: "Fish sauce 700 ml", price: 39, unit: "bottle" },
    { code: "P-300", name: "Coconut milk 1 L", price: 72, unit: "box" },
    { code: "P-400", name: "Palm sugar 500 g", price: 55, unit: "pack" },
  ],
  orderStatuses: [
    { code: "PAID", label: "Paid" },
    { code: "SHIPPED", label: "Shipped" },
    { code: "DELIVERED", label: "Delivered" },
  ],
};

const USERS = [
  { id: 1, name: "Somchai Jaidee", email: "somchai@example.com", provinceCode: "50", tier: "gold" },
  { id: 2, name: "Malee Sukjai", email: "malee@example.com", provinceCode: "10", tier: "silver" },
];

const CARTS = [
  { id: "C-1", userId: 1, items: [{ productCode: "P-300", qty: 2 }, { productCode: "P-400", qty: 1 }] },
  { id: "C-2", userId: 2, items: [] },
];

const ORDERS = [
  { id: 9001, userId: 1, statusCode: "DELIVERED", total: 284, createdAt: "2026-11-02" },
  { id: 9002, userId: 1, statusCode: "SHIPPED", total: 245, createdAt: "2026-11-20" },
  { id: 9003, userId: 1, statusCode: "PAID", total: 144, createdAt: "2026-12-08" },
  { id: 9004, userId: 2, statusCode: "PAID", total: 39, createdAt: "2026-12-09" },
];
const ORDER_ITEMS = {
  9001: [{ productCode: "P-100", qty: 1, price: 245 }, { productCode: "P-200", qty: 1, price: 39 }],
  9002: [{ productCode: "P-100", qty: 1, price: 245 }],
  9003: [{ productCode: "P-300", qty: 2, price: 72 }],
  9004: [{ productCode: "P-200", qty: 1, price: 39 }],
};
const SHIPMENTS = [
  { orderId: 9001, carrier: "Thailand Post", trackingNo: "EF123456789TH", status: "delivered" },
  { orderId: 9002, carrier: "Kerry Express", trackingNo: "KEX0098812", status: "in transit" },
];

// `code[]=a&code[]=b` (or `code=a`) → ["a", "b"]
const many = (url, name) => [...url.searchParams.getAll(`${name}[]`), ...url.searchParams.getAll(name)];
const byCode = (rows, url) => {
  const codes = many(url, "code");
  return codes.length ? rows.filter((row) => codes.includes(row.code)) : rows;
};

const routes = {
  master: (path, url) => {
    if (path === "/provinces") return byCode(MASTER.provinces, url);
    if (path === "/products") return byCode(MASTER.products, url);
    if (path === "/order-statuses") return byCode(MASTER.orderStatuses, url);
  },
  user: (path) => {
    const match = path.match(/^\/users\/(\d+)$/);
    if (match) return USERS.find((user) => user.id === Number(match[1]));
  },
  cart: (path) => {
    const match = path.match(/^\/carts\/by-user\/(\d+)$/);
    if (match) return CARTS.find((cart) => cart.userId === Number(match[1]));
  },
  order: (path, url) => {
    if (path === "/orders") {
      const userId = Number(url.searchParams.get("userId"));
      const limit = Number(url.searchParams.get("limit") || 10);
      const data = ORDERS.filter((order) => order.userId === userId).slice(0, limit);
      return { data, total: data.length };
    }
    const items = path.match(/^\/orders\/(\d+)\/items$/);
    if (items) return ORDER_ITEMS[items[1]] ?? [];
    if (path === "/shipments") {
      return SHIPMENTS.filter((shipment) => shipment.orderId === Number(url.searchParams.get("orderId")));
    }
  },
};

const PORTS = { master: 4001, user: 4002, cart: 4003, order: 4004 };

function start(name, port, { log = true, onRequest } = {}) {
  const server = http.createServer((req, res) => {
    onRequest?.(name, req);
    const url = new URL(req.url, `http://localhost:${port}`);
    // Internal services trust the gateway, but still expect its headers.
    if (!req.headers.authorization) {
      res.writeHead(401, { "content-type": "application/json" });
      return res.end(JSON.stringify({ message: "missing authorization" }));
    }
    const body = routes[name](url.pathname, url);
    if (log) console.log(`[${name}-service] ${req.method} ${decodeURIComponent(req.url)}  (${req.headers["x-request-id"]})`);
    res.writeHead(body === undefined ? 404 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify(body ?? { message: "not found" }));
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

// Pass `ports: { master: 0, ... }` to listen on free ports (used by the tests).
function startAll({ ports = PORTS, ...options } = {}) {
  return Promise.all(Object.entries(ports).map(([name, port]) => start(name, port, options)));
}

module.exports = { startAll, PORTS };

if (require.main === module) {
  startAll().then(() => console.log("master :4001, user :4002, cart :4003, order :4004"));
}
