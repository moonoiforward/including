const http = require("node:http");
const { including } = require("../..");

const API = process.env.JSONPLACEHOLDER_API || "https://jsonplaceholder.typicode.com";

function getPost(id, signal, headers) {
  return including({
    signal,
    headers,
    timeout: 5000,
    onError: (error, request) => console.warn("[jsonplaceholder]", request.model, error.status || error.code),
    list: [{
      model: "post",
      method: "GET",
      url: `${API}/posts/${id}`,
      includes: [
        { model: "author", method: "GET", url: `${API}/users/$1`, params: ["userId"], selects: ["id", "name", "email"] },
        {
          model: "comments", method: "GET", url: `${API}/posts/$1/comments`, params: ["id"], at: "comments", default: [],
          includes: [{ model: "author", method: "GET", url: `${API}/users?email=$1`, params: ["email"], at: "author", default: [] }],
        },
      ],
    }],
  }).then(({ post }) => {
    if (post?.isError && post.error?.status === 404) throw Object.assign(new Error("Post not found"), { statusCode: 404 });
    if (!post || post.isError || post.error) throw Object.assign(new Error("Upstream unavailable"), { statusCode: 502 });
    return post;
  });
}

function getUserFeed(userId, limit, signal) {
  return including({
    signal, timeout: 5000,
    list: [{ model: "posts", method: "GET", url: `${API}/users/${userId}/posts`, query: { _limit: Math.min(limit, 20) }, includes: [
      { model: "comments", method: "GET", url: `${API}/posts/$1/comments`, params: ["id"], at: "comments", default: [] },
    ] }],
  }).then(({ posts }) => {
    if (!posts || posts.isError) throw Object.assign(new Error("Feed unavailable"), { statusCode: 502 });
    return posts;
  });
}

function createPost(body, signal) {
  return including({ signal, timeout: 5000, list: [{
    model: "post", method: "POST", url: `${API}/posts`, body,
    includes: [{ model: "author", method: "GET", url: `${API}/users/$1`, params: ["userId"], selects: ["id", "name"] }],
  }] }).then(({ post }) => post);
}

function json(res, status, value) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

function body(req) {
  return new Promise((resolve, reject) => { let text = ""; req.on("data", (chunk) => { text += chunk; }); req.on("end", () => { try { resolve(JSON.parse(text || "{}")); } catch (error) { reject(error); } }); req.on("error", reject); });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const controller = new AbortController();
  req.once("close", () => controller.abort());
  const headers = req.headers["x-request-id"] ? { "x-request-id": req.headers["x-request-id"] } : undefined;
  try {
    let result;
    const post = url.pathname.match(/^\/posts\/(\d+)$/);
    const feed = url.pathname.match(/^\/users\/(\d+)\/feed$/);
    if (req.method === "GET" && post) result = await getPost(Number(post[1]), controller.signal, headers);
    else if (req.method === "GET" && feed) result = await getUserFeed(Number(feed[1]), Number(url.searchParams.get("limit") || 5), controller.signal);
    else if (req.method === "POST" && url.pathname === "/posts") result = await createPost(await body(req), controller.signal);
    else return json(res, 404, { message: "not found" });
    if (!res.destroyed) json(res, 200, result);
  } catch (error) { if (!res.destroyed) json(res, error.statusCode || 500, { message: error.message }); }
});

server.listen(process.env.PORT || 3000, () => console.log("JSONPlaceholder example: http://localhost:3000"));
