const http = require("node:http");
const { combining, including } = require("../..");

const API = process.env.DUMMYJSON_API || "https://dummyjson.com";

function userOverview(id, signal) {
  return including({ signal, timeout: 5000, list: [{
    model: "user", method: "GET", url: `${API}/users/${id}`,
    includes: [
      { model: "posts", method: "GET", url: `${API}/posts/user/$1`, params: ["id"], query: { limit: 5, select: "title,tags" }, at: "posts", default: [] },
      { model: "todos", method: "GET", url: `${API}/todos/user/$1`, params: ["id"], query: { limit: 5, select: "todo,completed" }, at: "todos", default: [] },
      { model: "carts", method: "GET", url: `${API}/carts/user/$1`, params: ["id"], at: "carts", default: [], includes: [{
        model: "product", method: "GET", url: `${API}/products`, query: { limit: 0, select: "title,price,brand,category" }, at: "products", on: "products.id", local: "id", foreign: "id", duplicate: false, default: [],
      }] },
    ],
  }] }).then(({ user }) => {
    if (user?.isError && user.error?.status === 404) throw Object.assign(new Error("User not found"), { statusCode: 404 });
    if (!user || user.isError) throw Object.assign(new Error("Upstream unavailable"), { statusCode: 502 });
    return user;
  });
}

function enrichCart(cart, signal) {
  return combining(cart, { signal, timeout: 5000, includes: [{
    model: "product", method: "GET", url: `${API}/products`, query: { limit: 0, select: "title,price,brand,category" },
    on: "products.id", local: "id", foreign: "id", duplicate: false, default: null,
  }] });
}

function searchProducts(query, signal) {
  return including({ signal, timeout: 5000, list: [{
    model: "products", method: "GET", url: `${API}/products/search`, query: { q: query, limit: 20, select: "title,price,category,brand" }, at: "products",
    includes: [{ model: "categoryInfo", method: "GET", url: `${API}/products/categories`, on: "category", local: "slug", foreign: "slug", selects: ["slug", "name"], default: null }],
  }] }).then(({ products }) => products);
}

function json(res, status, value) { res.writeHead(status, { "content-type": "application/json; charset=utf-8" }); res.end(JSON.stringify(value)); }
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const controller = new AbortController();
  req.once("close", () => controller.abort());
  try {
    let result;
    const user = url.pathname.match(/^\/users\/(\d+)\/overview$/);
    const carts = url.pathname.match(/^\/users\/(\d+)\/carts$/);
    if (req.method === "GET" && user) result = await userOverview(Number(user[1]), controller.signal);
    else if (req.method === "GET" && carts) result = (await userOverview(Number(carts[1]), controller.signal)).carts || [];
    else if (req.method === "GET" && url.pathname === "/products/search") result = await searchProducts(url.searchParams.get("q") || "", controller.signal);
    else if (req.method === "POST" && url.pathname === "/carts/enrich") result = await enrichCart(await new Promise((resolve, reject) => { let t = ""; req.on("data", (c) => { t += c; }); req.on("end", () => { try { resolve(JSON.parse(t || "{}")); } catch (e) { reject(e); } }); }), controller.signal);
    else return json(res, 404, { message: "not found" });
    if (!res.destroyed) json(res, 200, result);
  } catch (error) { if (!res.destroyed) json(res, error.statusCode || 500, { message: error.message }); }
});

const port = process.env.PORT || 3001;
server.listen(port, () => console.log(`DummyJSON example: http://localhost:${port}`));
