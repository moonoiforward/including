// A BFF / API gateway that builds one customer screen from four internal
// services. Run the services first (node services.js), then: node bff.js
// and open http://localhost:3000/customers/1/overview
const http = require("node:http");
const { randomUUID } = require("node:crypto");
// In your project: require("including")
const { including } = require("../..");

// Service addresses come from the environment, as in a real deployment.
const replaces = {
  MASTER_SERVICE: process.env.MASTER_SERVICE_URL || "http://localhost:4001",
  USER_SERVICE: process.env.USER_SERVICE_URL || "http://localhost:4002",
  CART_SERVICE: process.env.CART_SERVICE_URL || "http://localhost:4003",
  ORDER_SERVICE: process.env.ORDER_SERVICE_URL || "http://localhost:4004",
};

// One product lookup, reused by the cart and by each order.
const product = (on) => ({
  model: "product",
  method: "GET",
  url: "MASTER_SERVICE/products",
  on,
  foreign: "code",
  local: "code",
  selects: ["code", "name", "unit"],
});

function getCustomerOverview(userId, { headers, signal }) {
  const id = encodeURIComponent(userId);
  return including({
    replaces,
    headers, // forwarded to every service: authorization, x-request-id
    signal,
    timeout: 3000,
    // error.kind is "http" (with status), "timeout" or "network" (with code).
    // Log what you need, not credentials.
    onError: (error, request) =>
      console.warn(`[bff] ${request.model} failed (${error.status ?? error.code ?? error.kind}) x-request-id=${headers["x-request-id"]}`),
    // The three entries run in parallel.
    list: [
      {
        model: "customer",
        method: "GET",
        url: `USER_SERVICE/users/${id}`,
        includes: [{
          // batch: one request for the province
          model: "province",
          method: "GET",
          url: "MASTER_SERVICE/provinces",
          on: "provinceCode",
          foreign: "code",
          local: "code",
        }],
      },
      {
        model: "cart",
        method: "GET",
        url: `CART_SERVICE/carts/by-user/${id}`,
        // batch: one request for every cart line
        includes: [product("items.productCode")],
      },
      {
        model: "orders",
        method: "GET",
        url: "ORDER_SERVICE/orders",
        query: { userId, limit: 5 },
        at: "data",
        includes: [
          {
            // batch: one request for the statuses of all orders
            model: "status",
            method: "GET",
            url: "MASTER_SERVICE/order-statuses",
            on: "statusCode",
            foreign: "code",
            local: "code",
          },
          {
            // params: one request per order, id in the URL
            model: "items",
            method: "GET",
            url: "ORDER_SERVICE/orders/$1/items",
            params: ["id"],
            // batch inside each order's items
            includes: [product("productCode")],
          },
          {
            // each: one request per order, id in the query (?orderId=)
            model: "shipment",
            method: "GET",
            url: "ORDER_SERVICE/shipments",
            on: "id",
            foreign: "orderId",
            each: true,
            default: [],
          },
        ],
      },
    ],
  });
}

function createServer() {
  return http.createServer(async (req, res) => {
    const match = req.url.match(/^\/customers\/(\d+)\/overview$/);
    if (req.method !== "GET" || !match) {
      res.writeHead(404, { "content-type": "application/json" });
      return res.end(JSON.stringify({ message: "not found" }));
    }
    // Stop the upstream requests if the client goes away.
    const controller = new AbortController();
    res.on("close", () => controller.abort());

    const headers = {
      authorization: req.headers.authorization || "Bearer demo-token",
      "x-request-id": req.headers["x-request-id"] || randomUUID(),
    };
    try {
      const { customer, cart, orders } = await getCustomerOverview(match[1], { headers, signal: controller.signal });
      // A failed top-level entry is { isError: true, error }; the customer is required.
      if (!customer || customer.isError) {
        res.writeHead(502, { "content-type": "application/json" });
        return res.end(JSON.stringify({ message: "customer service unavailable" }));
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        customer,
        cart: cart?.isError ? null : cart,
        orders: orders?.isError ? [] : orders,
      }, null, 2));
    } catch (error) {
      // An invalid config (IncludingConfigError) or a cancelled request.
      if (!res.headersSent && !res.destroyed) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: "internal error" }));
      }
    }
  });
}

module.exports = { getCustomerOverview, createServer };

if (require.main === module) {
  createServer().listen(3000, () => console.log("BFF on http://localhost:3000/customers/1/overview"));
}
