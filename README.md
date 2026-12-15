# including — Declarative REST API Composition for Node.js

[![npm version](https://img.shields.io/npm/v/including.svg)](https://www.npmjs.com/package/including)
[![license](https://img.shields.io/npm/l/including.svg)](https://www.npmjs.com/package/including)

**Join REST APIs like database relations.**

Use `including` to fetch data from multiple REST APIs and join related records in a single JSON response.

[ภาษาไทย](#thai) · [Quick start](#quick-start) · [Join modes](#choose-a-join-mode) · [Why including?](#why-including) · [Nested example](#deeply-nested-example-a-cart-page-from-dummyjson) · [Microservices BFF](#microservices-example-a-bff-over-internal-services) · [AI-assisted refactoring](#ai-assisted-legacy-code-refactoring) · [Production](#production-considerations) · [API reference](#api-reference) · [Cancellation](#request-cancellation) · [Express.js](#expressjs-example) · [NestJS](#nestjs-example) · [Example data sources](#example-data-sources)

## Install

```sh
npm install including
```

Requires Node.js 16.20.2 or later. The examples use CommonJS (`require`). [TypeScript declarations](#typescript) are included.

<a id="quick-start-combine-two-api-responses"></a>

## Quick start

Fetch a post from [JSONPlaceholder](https://jsonplaceholder.typicode.com/) and attach its author. Save this as `post.cjs` and run `node post.cjs`.

```js
const { including } = require("including");
const API = "https://jsonplaceholder.typicode.com";

including({
  list: [{
    model: "post",
    method: "GET",
    url: `${API}/posts/1`,
    includes: [{
      model: "author",
      method: "GET",
      url: `${API}/users/$1`,
      params: ["userId"],
      selects: ["id", "name"],
    }],
  }],
}).then(({ post }) => console.log(post.author));
```

`params` takes `post.userId` and puts it in place of `$1`. For post 1, the second request goes to `/users/1`. The example prints just the two fields selected for `post.author`.

```json
{ "id": 1, "name": "Leanne Graham" }
```

Already have the post in memory? Use [`combining()`](#enrich-rows-from-a-database-or-cache) to fetch only the related data. For a list of posts, try a [batch join](#batch-join-to-reduce-n1-requests).

<a id="thai"></a>

## ภาษาไทย

### รวมข้อมูลจากหลาย API ด้วย config เดียว

หน้าจอหนึ่งหน้ามักต้องใช้ข้อมูลจากหลาย service เช่น หน้าคำสั่งซื้อที่ต้องแสดงข้อมูลลูกค้า สินค้า สถานะ และการจัดส่ง ถ้าเขียนเอง โค้ดจะมีทั้ง `fetch` ซ้อนกันหลายชั้น `Promise.all` ลูปจับคู่ข้อมูล และ `try/catch` ทุกชั้น แล้วยังต้องเขียนแบบเดิมซ้ำในทุก endpoint

`including` ให้คุณบอกแค่สองอย่าง คือ **ข้อมูลมาจากไหน** และ **เชื่อมกันด้วย field อะไร** ที่เหลือ library ทำให้ ได้แก่ ส่ง request พร้อมกันเมื่อทำได้ รวมหลาย ID เป็น request เดียวเมื่อ API รองรับ และวางผลลัพธ์กลับเข้าไปในแต่ละแถว

```js
const { including } = require("including");

async function getPost(id) {
  const { post } = await including({
    list: [{
      model: "post",
      method: "GET",
      url: `https://jsonplaceholder.typicode.com/posts/${id}`,
      includes: [{
        model: "author",                // ชื่อ field ที่จะเพิ่มเข้าไปใน post
        method: "GET",
        url: "https://jsonplaceholder.typicode.com/users/$1",
        params: ["userId"],             // นำ post.userId ไปแทน $1
        selects: ["id", "name"],        // เก็บเฉพาะ field ที่ใช้
      }],
    }],
  });
  return post;
}

getPost(1).then((post) => console.log(post.author));
// { id: 1, name: "Leanne Graham" }
```

### เหมาะกับงานแบบไหน

- **BFF หรือ API gateway** บน Express.js หรือ NestJS ที่รวมข้อมูลจาก microservice หลายตัว เช่น master, user, cart และ order ให้แอปเรียกครั้งเดียวได้ข้อมูลครบ
- **เติมข้อมูลให้แถวที่มีอยู่แล้ว** จากฐานข้อมูลหรือ cache ด้วย `combining()` โดยไม่ต้องดึงข้อมูลหลักซ้ำ
- **ลดปัญหา N+1 request** เมื่อ API ปลายทางรับหลาย ID ได้ในครั้งเดียว
- **ปรับโค้ดเก่า** ที่มี `fetch` ซ้อนกันกระจายอยู่ทั่วโปรเจกต์ ทยอยเปลี่ยนทีละ endpoint ได้ และใช้เป็นรูปแบบกลางให้ทั้งคนและ AI coding agent เขียนตามแบบเดียวกัน

### เลือกวิธี join จากรูปแบบของ API ปลายทาง

| API ปลายทาง | ใช้ | จำนวน request |
| --- | --- | --- |
| ค้นทีละรายการด้วย URL เช่น `/users/5` | `params: ["userId"]` กับ `/users/$1` | 1 ครั้งต่อแถว |
| รับหลาย ID ใน request เดียว เช่น `?id[]=1&id[]=2` | `on` + `foreign` + `local` | 1 ครั้งต่อทั้งชุด |
| กรองทีละรายการแม่ เช่น `?postId=1` | `on` + `foreign` + `each: true` | 1 ครั้งต่อแถว |

ถ้ามีข้อมูลหลักอยู่แล้ว ใช้ `combining(rows, { includes })` แทน `including()`

### ความสามารถที่ได้มาพร้อมกัน

- request ที่ไม่ต้องรอกันจะรันพร้อมกัน
- service ตัวหนึ่งล่ม หน้าจอยังตอบได้ field นั้นใช้ `buildError()`, `default` หรือ `null` และ `onError` บอกว่า request ไหนล้มเหลว
- ส่ง header เช่น `authorization` และ `x-request-id` ต่อให้ทุก service
- [ยกเลิก request ทั้งชุด](#request-cancellation) เมื่อผู้ใช้ปิดการเชื่อมต่อ
- config ผิด เช่น ไม่มี `url` หรือใช้ `params` คู่กับ `on` จะได้ `IncludingConfigError` ก่อนส่ง request แรก
- ใส่ `log: "./logs"` (โฟลเดอร์ที่จะเก็บไฟล์) เพื่อดูว่า request ไหนถูกส่งก่อนหลัง ใช้เวลาเท่าไร และอะไรรันพร้อมกัน เหมาะกับช่วงหัดใช้งานหรือ debug config ([ดูรายละเอียด](#request-log-files))
- มี type declarations สำหรับ TypeScript ในตัว

### ตัวอย่างใน README นี้

- [ข้อมูลซ้อน 5 ชั้นจาก DummyJSON](#deeply-nested-example-a-cart-page-from-dummyjson): ตะกร้า → เจ้าของ → โพสต์ → คอมเมนต์ → ผู้เขียนคอมเมนต์ เทียบโค้ด `fetch` ที่เขียนเอง (18 request) กับ `including` (13 request) ซึ่งได้ผลลัพธ์เดียวกัน
- [BFF รวม microservice 4 ตัว](#microservices-example-a-bff-over-internal-services): request เดียวจากแอปกลายเป็น 15 request ภายใน พร้อม diagram และโค้ดที่รันได้จริงใน `examples/microservices-bff`
- [Express.js](#expressjs-example) และ [NestJS](#nestjs-example): การแปลงข้อผิดพลาดเป็น HTTP response และการยกเลิก request
- [ปรับโค้ดเก่าโดยใช้ AI ช่วย](#ai-assisted-legacy-code-refactoring): ตัวอย่างก่อนและหลัง ขั้นตอน และ prompt สำหรับ AI coding agent

### อัปเกรดจาก 0.0.27 เป็น 0.1.0

ดู [คู่มืออัปเกรดฉบับเต็ม](#upgrade-010) สำหรับรายละเอียดการตรวจ config และการเปลี่ยนแปลงผลลัพธ์

- ตั้งชื่อ `model` ใน `list` ให้ไม่ซ้ำกัน และตรวจชื่อใน `includes` กับ `branches` ของแต่ละ parent รวมกันด้วย
- เลือกใช้ `selects` หรือ `excludes` อย่างใดอย่างหนึ่งต่อรายการ หากใช้พร้อมกันหรือตั้งชื่อซ้ำ ระบบจะส่ง `IncludingConfigError` ก่อนเริ่ม HTTP request
- เมื่อเขียนทับ field เดิม ข้อมูลใหม่จะแทนที่ค่าทั้งหมด หากต้องการเก็บค่าเดิมให้ใช้ชื่อ `model` ใหม่
- หลังเลือก field แถวที่ไม่มี field เหลือจะเป็น `{}` และยังอยู่ตำแหน่งเดิม ส่วนข้อมูลที่ Join ไม่พบจะยังเป็น `null`
- หากเคยส่ง token ผ่าน `headerIs` ของ [Builder ทั้งสามตัว](#migrating-from-deprecated-include-builders) ให้ตรวจ log ของระบบเดิม เพราะ token อาจเคยติดไปกับ URL หรือ body

### อัปเกรดจาก 0.1.0 เป็น 0.1.1

- ใช้ `selects` และ `excludes` เป็นอาร์เรย์ของชื่อฟิลด์ เช่น `selects: ["id"]` เลือกเพียงอย่างเดียวต่อรายการ หากระบุ `local` หรือ `foreign` ให้ใช้สตริงที่ไม่ว่าง ระบบจะตรวจค่าเหล่านี้ก่อนส่ง HTTP
- ระบุ `local` สำหรับ Batch Join เพื่อจับคู่ด้วยฟิลด์ที่ต้องการ เมื่อหลายแถวใช้ ID เดี่ยว ระบบจะสร้างดัชนีและเลือกรายการแรกที่ตรงกัน ส่วนการ Join ด้วยอาร์เรย์ ID จะเรียงตามผลจาก API
- การ Join จะรักษาตำแหน่ง `null` และข้อมูลผสมในฟิลด์อื่นไว้ตามเดิม ดู [ตัวอย่างและข้อจำกัด](#join-shapes-and-performance)
- ถ้าใช้ `sessions` ให้ตั้งชื่อแยกกันในแต่ละ root เพราะทุก root ในการเรียกครั้งเดียวกันใช้พื้นที่เก็บค่าร่วมกันและทำงานพร้อมกัน

### การจัดการ Concurrency และ Pagination

`including` ออกแบบให้ request ที่เป็นอิสระต่อกันในระดับเดียวกันเริ่มทำงานพร้อมกันเพื่อลดเวลารอ ทุกครั้งที่ข้อมูลจาก parent พร้อม ระบบจะเริ่ม `includes` และ `branches` ของ parent นั้นได้ทันที โดยไม่ต้องรอให้ parent อื่นทำงานเสร็จ

**แอปเป็นผู้ควบคุมจำนวน request ที่ทำงานพร้อมกัน** เพราะแต่ละ service รองรับโหลดได้ต่างกัน ตัวอย่างเช่น ถ้าหนึ่งหน้ามี 20 แถว และมี `each: true` สองรายการที่เรียก API แยกกันทุกแถว ก็อาจเริ่มได้ถึง 40 request พร้อมกันในระดับนั้น

- ถ้า API รองรับ pagination ให้กำหนดขนาดหน้าที่เหมาะสมและประมวลผลทีละหน้า
- ถ้ามีข้อมูลอยู่แล้ว ให้แบ่งเป็นชุดแล้ว `await combining()` ทีละชุด [ดูตัวอย่าง](#controlling-concurrency)
- หากต้องจำกัดจำนวน request รวมจากผู้ใช้หลายคน ให้กำหนดเพดานร่วมในแอปหรือ API gateway

### แยกกรณีจับคู่ไม่พบกับกรณี API ล้มเหลว (0.1.2)

ในเวอร์ชันนี้ `buildDefault` และ `buildError` ต้องคืนค่าโดยตรง ระบบจะไม่รอ `Promise` จากฟังก์ชัน `async`

- `buildDefault()` กำหนดค่าต่อแถวเมื่อ batch include มี `on` และไม่ได้เปิด `each` แต่จับคู่ไม่ได้ ถ้าเป็นอาร์เรย์ ID จะเรียกเมื่อไม่พบเลยทั้งชุด
- `buildError()` กำหนดค่าทดแทนหนึ่งครั้งต่อ request ที่ล้มเหลวใน `list[]` หรือ `includes[]` เช่น `buildError: () => []` โดย `onError` และ `onDone` ยังได้รับข้อผิดพลาดตามเดิม
- `acceptStatusCodes: [404]` เพิ่ม 404 เป็นสถานะสำเร็จสำหรับรายการนั้น โดยยังรับ 2xx เสมอ ต้องตรวจรูปแบบ body ให้ใช้กับการจับคู่ได้ [ดูตัวอย่าง](#include-fallbacks)

### ข้อควรรู้ก่อนใช้งานจริง

- **ค่าใน `params` ไม่ถูก encode** ใช้กับ field ที่เชื่อถือได้ เช่น ID ที่เป็นตัวเลข หรือตรวจค่าก่อน
- **batch join ลด request ได้เฉพาะเมื่อ API ปลายทางรับหลาย ID ได้**
- **ไม่มี retry และ cache** request ที่ล้มเหลวจะล้มเหลวครั้งเดียว
- **include ที่ล้มเหลวไม่ทำให้ทั้งหน้าล้ม** แอปต้องตัดสินเองว่าข้อมูลส่วนไหนจำเป็น และตอบ error ให้เหมาะสม
- **กำหนด URL และ config ฝั่ง server เท่านั้น** อย่ารับจาก client อ่านเพิ่มที่ [Production considerations](#production-considerations) และ [Security](#security)

<a id="join-results"></a>

## Choose a join mode

| Use case | Options | Requests to the related endpoint |
| --- | --- | --- |
| The API accepts several IDs in one request | `on: "userId"`, `foreign: "id"`, `local: "id"` | One batch request for that include and its parent data |
| The API looks up one record by URL | `params: ["userId"]` and `/users/$1` | One request per row with a usable value |
| The API filters one parent at a time | `each: true`, `on: "id"`, `foreign: "postId"` | One request per row with a usable value |
| You need a separate result, such as a list of authors | `branches` | Uses the join mode of each branch |
| You already have the parent rows from a database or cache | `combining(data, { includes })` | Fetches only the related data |

Independent requests can run in parallel. Choose a mode and page size that fit the upstream API's request and URL limits.

### Batch join to reduce N+1 requests

This config loads three posts, collects their author IDs, and requests the authors as a batch. The child API must support filtering by several IDs. Use `delimiter: ","` if your API expects a comma-separated list instead of repeated array parameters.

```js
// batch-join.js
const { including } = require("including");

async function listPosts() {
  const { posts } = await including({
    list: [{
      model: "posts",
      method: "GET",
      url: "https://jsonplaceholder.typicode.com/posts",
      query: { id: [1, 11, 21] },
      includes: [{
        model: "author",
        method: "GET",
        url: "https://jsonplaceholder.typicode.com/users",
        on: "userId",
        foreign: "id",
        local: "id",
        duplicate: false,
        selects: ["id", "name"],
      }],
    }],
  });
  return posts;
}

module.exports = { listPosts };
```

`on` reads the ID from the post, `foreign` names the filter sent to the users API, and `local` identifies the matching field in the user response. `duplicate: false` removes repeated IDs from the batch.

The example assumes that the upstream API accepts the array query encoding used by the library. Check the actual response and request log before relying on the expected batch behavior; a public API can change independently of this package.

### Enrich rows from a database or cache

Use `combining()` when your application already has the parent data. This example enriches cart rows with product details from [DummyJSON](https://dummyjson.com/docs/products).

```js
// enrich-cart.js
const { combining } = require("including");

function enrichCart(rows) {
  return combining(rows, {
    includes: [{
      model: "product",
      method: "GET",
      url: "https://dummyjson.com/products/$1",
      params: ["productId"],
      selects: ["id", "title", "price"],
    }],
  });
}

module.exports = { enrichCart };
```

Call `enrichCart([{ productId: 1, quantity: 2 }])` to add a `product` field to the row. `combining()` returns the enriched rows directly.

### More backend use cases

- **Dashboard endpoint.** Put independent entries such as `profile`, `orders`, and `notifications` in one `list`. The result uses each entry's `model` as its key.
- **Nested microservice data.** Fetch orders, include customers, then add an address include inside the customer entry using the customer's `addressId`.
- **Page with related filters.** Return posts and a separate list of distinct authors. Use a batch `branches` entry with `on: "data.userId"` on an array response framed under `data`.
- **Optional enrichment.** Return the main record when an optional upstream request fails. An include uses `buildError()`, `default` or `null`. Use `onError` to record the failed dependency.

## Why including?

As backend applications grow, REST API composition often becomes scattered across endpoints. Each endpoint may implement its own HTTP requests, nested loops, `Promise.all` calls, data matching, error handling, and response transformations.

AI coding agents can generate this code quickly. But generating code faster does not automatically make a codebase easier to maintain. Repeated implementations can still accumulate technical debt, even when they are generated by AI.

`including` moves repetitive API composition logic into a shared execution engine. Instead of describing every step of fetching and joining data, describe where the data comes from and how records relate.

- **Declarative relationships:** express REST API joins using a configuration tree.
- **Incremental refactoring:** replace orchestration logic one endpoint at a time.
- **Batch joins:** reduce N+1 requests when the upstream API supports batch filtering.
- **Nested composition:** describe relationships several services deep.
- **Parallel execution:** independent requests can run concurrently.
- **Partial failure handling:** optional dependencies can return defaults instead of failing the entire response.
- **Cancellation and timeouts:** pass an `AbortSignal` and configure HTTP request timeouts.
- **Existing data enrichment:** attach REST API data to rows from a database or cache with `combining()`.
- **Consistent implementation:** humans and AI coding agents can use the same configuration interface and execution engine.

The goal is not simply less code to write. It is **less repetitive logic to maintain**. A declarative configuration may still be lengthy for a complex response; the benefit is separating the data relationship from the mechanics of execution.

### Where it fits

```text
Web / Mobile application
           |
           | one HTTP request
           v
Backend for Frontend (Express.js / NestJS)
           |
           v
       including
   fetch / batch / join
     /     |     |     \
 Master   User  Cart   Order
  REST    REST  REST   REST
```

`including` is a library embedded in your Node.js application, not a standalone API gateway or a replacement for your existing services. Authorization, domain rules, transaction boundaries and public HTTP response policies remain application responsibilities.

### When to use it

| Use case | Fit |
| --- | --- |
| Compose data from multiple REST APIs | Direct fit |
| Refactor repetitive legacy HTTP orchestration | Direct fit |
| Build BFF, dashboard or API aggregation endpoints | Direct fit |
| Enrich existing database or cache records | Direct fit with `combining()` |
| Join nested microservice data | Direct fit, subject to request and data size limits |
| Complex business workflows, Saga or distributed transactions | Keep a dedicated workflow or application layer |
| Database transactions and SQL joins | Use a database or ORM |
| Streaming, WebSocket or event-driven processing | Use appropriate streaming or messaging tools |

### How it relates to other tools

| Approach | Primary purpose |
| --- | --- |
| Fetch / Axios | Make HTTP requests |
| Promise.all | Coordinate concurrent promises |
| DataLoader | Batch and cache data loading |
| ORM | Query database relations |
| GraphQL | Schema-based data querying and execution |
| API gateway | Routing and gateway policies |
| including | Declarative REST API relationships and composition inside Node.js |

These tools are not necessarily alternatives. `including` can be used alongside existing services, ORMs and application frameworks. You do not need to migrate your REST APIs to GraphQL.

## Deeply nested example: a cart page from DummyJSON

Real BFF pages often need data that is several services deep. This example builds a cart page from [DummyJSON](https://dummyjson.com/docs) with five levels of related data:

```text
carts                      GET /carts?limit=2
├─ owner                   GET /users/:userId            (one per cart)
│  └─ posts                GET /posts/user/:id           (one per owner)
│     └─ comments          GET /comments/post/:id        (one per post)
│        └─ user.profile   GET /users/:user.id           (one per comment)
└─ products[].detail       GET /products?limit=0         (one for all cart lines)
   └─ categoryInfo         GET /products/categories      (one for all products)
```

### The problem: joining by hand

With plain `fetch`, every level needs its own loop, `Promise.all`, and merge step. Each cart line also gets its own product request:

```js
// cart-page-by-hand.js
const API = "https://dummyjson.com";

async function getJson(path) {
  const response = await fetch(`${API}${path}`);
  if (!response.ok) throw new Error(`${response.status} ${path}`);
  return response.json();
}

async function getCartPageByHand(limit = 2) {
  const { carts } = await getJson(`/carts?limit=${limit}&select=userId,products,total`);
  const categories = await getJson("/products/categories");

  return Promise.all(carts.map(async (cart) => {
    const owner = await getJson(`/users/${cart.userId}?select=firstName,lastName,email`);
    const { posts } = await getJson(`/posts/user/${owner.id}?limit=2&select=title`);
    owner.posts = await Promise.all(posts.map(async (post) => {
      const { comments } = await getJson(`/comments/post/${post.id}?limit=2`);
      post.comments = await Promise.all(comments.map(async (comment) => {
        const { company } = await getJson(`/users/${comment.user.id}?select=company`);
        comment.user.profile = { company: { name: company.name, title: company.title } };
        return comment;
      }));
      return post;
    }));

    cart.products = await Promise.all(cart.products.map(async (line) => {
      const detail = await getJson(`/products/${line.id}?select=brand,category,rating`);
      const category = categories.find((c) => c.slug === detail.category);
      detail.categoryInfo = category ? { slug: category.slug, name: category.name } : null;
      return { ...line, detail };
    }));
    return { ...cart, owner };
  }));
}

module.exports = { getCartPageByHand };
```

This works, but:

- The nesting of the code follows the nesting of the data, so adding a level means another `Promise.all` inside the others.
- Cart lines fetch their products one by one: 6 requests for 6 lines in the example dataset.
- One failed request rejects the whole page. Making a level optional needs a `try`/`catch` at that level.
- Every level repeats the same fetch, merge and `null` checks.

### The solution: describe the tree

With `including`, the config has the same shape as the result. Each entry says where its data comes from and how it joins to its parent:

```js
// cart-page.js
const { including } = require("including");

const API = "https://dummyjson.com";

async function getCartPage({ limit = 2, signal } = {}) {
  const { carts } = await including({
    signal,
    timeout: 5000,
    onError: (error, request) => console.warn(`${request.model} failed: ${request.url}`),
    list: [{
      model: "carts",
      method: "GET",
      url: `${API}/carts`,
      query: { limit, select: "userId,products,total" },
      at: "carts",
      includes: [
        {
          // 1 request per cart: /users/1, /users/2
          model: "owner",
          method: "GET",
          url: `${API}/users/$1`,
          params: ["userId"],
          query: { select: "firstName,lastName,email" },
          includes: [{
            // 1 request per owner
            model: "posts",
            method: "GET",
            url: `${API}/posts/user/$1`,
            params: ["id"],
            query: { limit: 2, select: "title" },
            at: "posts",
            includes: [{
              // 1 request per post
              model: "comments",
              method: "GET",
              url: `${API}/comments/post/$1`,
              params: ["id"],
              query: { limit: 2 },
              at: "comments",
              includes: [{
                // 1 request per comment; result lands at comment.user.profile
                model: "profile",
                method: "GET",
                url: `${API}/users/$1`,
                params: ["user.id"],
                query: { select: "company" },
                selects: ["company.name", "company.title"],
              }],
            }],
          }],
        },
        {
          // 1 shared request for the product details of all cart lines
          model: "detail",
          method: "GET",
          url: `${API}/products`,
          query: { limit: 0, select: "brand,category,rating" },
          at: "products",
          on: "products.id",
          local: "id",
          includes: [{
            // 1 request for all products
            model: "categoryInfo",
            method: "GET",
            url: `${API}/products/categories`,
            on: "category",
            local: "slug",
            selects: ["slug", "name"],
          }],
        },
      ],
    }],
  });
  return carts;
}

module.exports = { getCartPage };

if (require.main === module) {
  getCartPage()
    .then((carts) => console.log(JSON.stringify(carts[0], null, 2)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
```

Run `node cart-page.js`. Both versions aim to return the same data on the successful path. In the original example dataset with six cart lines, `including` sends **13 requests instead of 18** because all cart lines share one product request. This is a request-count illustration (five fewer requests, approximately 28%), not a universal latency benchmark. Counts depend on the actual posts, comments and cart lines returned, and the batched full-catalog lookup trades fewer requests for a larger payload. The two versions also differ in failure handling.

The first cart, shortened (illustrative public API data):

```js
{
  id: 1,
  userId: 1,
  products: [
    {
      id: 162,
      title: "Blue Frock",
      quantity: 4,
      // ...the other cart line fields
      detail: {
        id: 162,
        category: "tops",
        rating: 4.17,
        categoryInfo: { slug: "tops", name: "Tops" },
      },
    },
    // ...3 more lines
  ],
  total: 13037.88,
  owner: {
    id: 1,
    firstName: "Emily",
    lastName: "Johnson",
    email: "emily.johnson@x.dummyjson.com",
    posts: [{
      id: 15,
      title: "The trees, therefore, must be such old",
      comments: [
        {
          id: 59,
          body: "Great thinking!",
          postId: 15,
          likes: 1,
          user: {
            id: 74,
            username: "penelopeh",
            fullName: "Penelope Harper",
            profile: { company: { name: "Auer, Hettinger and Bradtke", title: "Engineer" } },
          },
        },
        // ...1 more comment
      ],
    }],
  },
}
```

### How each level joins

| Level | Join | Why this mode |
| --- | --- | --- |
| `owner` | `params: ["userId"]` → `/users/$1` | DummyJSON looks up one user by URL. |
| `posts` | `params: ["id"]` → `/posts/user/$1` | Posts are listed per user. `id` is the owner's id at this level. |
| `comments` | `params: ["id"]` → `/comments/post/$1` | Comments are listed per post. |
| `profile` | `params: ["user.id"]` → `/users/$1` | A nested path: the result is written next to the field, at `comment.user.profile`. |
| `detail` | `on: "products.id"`, `local: "id"` | One request loads the products and `including` matches each cart line by `id`, across every cart; no multi-ID filter is assumed. |
| `categoryInfo` | `on: "category"`, `local: "slug"` | Runs once on the product list before the lines are matched, so it is one request. |

Things to keep in mind with deep trees:

- **`at` picks the rows** for the next level: `posts` and `comments` unwrap `{ posts: [...] }` and `{ comments: [...] }` so their includes see the rows.
- **Keep the join field in `selects`.** In this example, `categoryInfo` keeps `slug` because the projected child data must still be matchable. With only `["name"]`, the category join would not have its matching key.
- **Per-row levels multiply.** `owner`, `posts`, `comments` and `profile` send one request per row of the level above. Keep their `limit` small, or use a batch join when the API accepts several IDs.
- **`limit: 0` loads the whole product list.** That is fine for the small example catalog (194 products in the original dataset). For a large catalog, use an API that filters by several IDs and set `foreign`.
- **A failed include need not fail the page.** The failed include gets `buildError()`, `default` or `null`, and `onError` reports which request failed. The application must still decide whether that dependency is required.

## Microservices example: a BFF over internal services

A common setup has one small service per domain, for example `master` (provinces, products, order statuses), `user`, `cart` and `order`. Each screen in the app needs data from several of them. A BFF (backend for frontend) or API gateway takes one request from the app, calls the internal services, joins the results and returns one JSON response. `including` is the join layer of that BFF.

![including as a BFF: one client request becomes 15 internal requests to master, user, cart and order services, joined into one JSON response](assets/microservices-bff.svg)

The runnable code is in [`examples/microservices-bff`](examples/microservices-bff): `services.js` starts the four services with in-memory data, and `bff.js` serves `GET /customers/:id/overview`.

For NestJS projects, see the multi-case reference applications:

- [`examples/jsonplaceholder`](examples/jsonplaceholder): a `node:http` server with post detail, nested comments, user feed, create-with-include and request cancellation.
- [`examples/dummyjson`](examples/dummyjson): a `node:http` server with user dashboard, nested carts, batch product joins, `combining()` enrichment and product search.

Both examples use only Node.js built-ins plus `including`, so they can be copied into Express, NestJS or another framework without adding framework-specific dependencies.

```bash
node examples/microservices-bff/services.js
```

```bash
node examples/microservices-bff/bff.js
```

```bash
curl http://localhost:3000/customers/1/overview
```

### The BFF config

```js
const { including } = require("including");

// Service addresses come from the environment, as in a real deployment.
const replaces = {
  MASTER_SERVICE: process.env.MASTER_SERVICE_URL || "http://localhost:4001",
  USER_SERVICE: process.env.USER_SERVICE_URL || "http://localhost:4002",
  CART_SERVICE: process.env.CART_SERVICE_URL || "http://localhost:4003",
  ORDER_SERVICE: process.env.ORDER_SERVICE_URL || "http://localhost:4004",
};

// One reusable product lookup definition, used by the cart and each order.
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
    onError: (error, request) =>
      console.warn(`[bff] ${request.model} failed (${error.status ?? error.code ?? error.kind})`),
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
```

The HTTP handler in `bff.js` forwards `authorization` and an `x-request-id`, aborts the upstream requests when the client disconnects, and returns `502` only when the customer itself cannot be loaded.

The example assumes that all four services are trusted and authorized to receive the forwarded credentials. In production, forward authorization only to services that need it and use an explicit header policy. Reusing a product configuration does not imply cross-include caching or request deduplication.

### The response (shortened)

```json
{
  "customer": {
    "id": 1,
    "name": "Somchai Jaidee",
    "provinceCode": "50",
    "province": { "code": "50", "name": "Chiang Mai" }
  },
  "cart": {
    "id": "C-1",
    "items": [
      {
        "productCode": "P-300",
        "qty": 2,
        "product": { "code": "P-300", "name": "Coconut milk 1 L", "unit": "box" }
      }
    ]
  },
  "orders": [
    {
      "id": 9001,
      "statusCode": "DELIVERED",
      "total": 284,
      "status": { "code": "DELIVERED", "label": "Delivered" },
      "items": [
        {
          "productCode": "P-100",
          "qty": 1,
          "price": 245,
          "product": { "code": "P-100", "name": "Jasmine rice 5 kg", "unit": "bag" }
        }
      ],
      "shipment": [
        { "orderId": 9001, "carrier": "Thailand Post", "trackingNo": "EF123456789TH", "status": "delivered" }
      ]
    }
  ]
}
```

### What the services see

For customer 1 with 3 orders, the services log 15 requests, all with the same `x-request-id`:

```text
[user-service]   GET /users/1
[cart-service]   GET /carts/by-user/1
[order-service]  GET /orders?userId=1&limit=5
[master-service] GET /provinces?code[]=50
[master-service] GET /products?code[]=P-300&code[]=P-400
[master-service] GET /order-statuses?code[]=DELIVERED&code[]=SHIPPED&code[]=PAID
[order-service]  GET /orders/9001/items        (and 9002, 9003)
[master-service] GET /products?code[]=P-100&code[]=P-200   (one per order)
[order-service]  GET /shipments?orderId=9001   (and 9002, 9003)
```

### Why this fits a BFF

- **Each service stays simple.** The order service does not call the master service to add product names. The BFF joins them.
- **Shared lookups are batched.** All cart lines need product names, and `on` + `local` turns that into one request to the master service.
- **Service addresses are configuration.** `replaces` maps `USER_SERVICE` and the others to URLs from the environment, so the same config runs locally, in Docker Compose or in Kubernetes.
- **One failing service need not take down the screen.** If the order service is down, `orders` is `{ isError: true, error }`, while `customer` and `cart` still load. `onError` logs which service failed. Decide at the application layer whether a partial response is acceptable.
- **Headers and cancellation are passed through.** `headers` reaches every service, and `signal` stops upstream requests when the client leaves.
- **Mistakes are caught before any request.** A config such as `params` together with `on` throws `IncludingConfigError` at the start.

Things to keep in mind:

- `items` and `shipment` send one request per order because these endpoints take one order ID. With `limit: 5` that is at most 5 each if the service honors the limit. An endpoint that accepts `orderId[]` would let a batch join send 1 instead.
- `including` does not limit concurrency: every per-row request of a level starts at once. Controlling the load on each service is the application's job; keep `limit` small or split the rows (see [Production considerations](#production-considerations)).

## AI-assisted legacy code refactoring

**In the age of vibe coding, generating code is cheap. Maintaining complexity is not.**

A coding agent can rewrite HTTP requests, loops and data matching from scratch. Another approach is to let it identify the relationships already present in a legacy codebase and express them using `including`.

```text
Legacy HTTP orchestration
        |
        v
AI coding agent + existing tests
        |
        v
Declarative relationship configuration
        |
        v
including (shared execution engine)
        |
        v
Regression tests / human review
```

### Before: imperative enrichment

Suppose an existing backend already loads posts from a database, cache or another API. It then fetches each author separately and manually attaches the result.

```js
async function enrichPosts(posts, signal) {
  return Promise.all(posts.map(async (post) => {
    if (post.userId == null || post.userId === "") {
      return { ...post, author: null };
    }
    try {
      const response = await fetch(
        `https://jsonplaceholder.typicode.com/users/${encodeURIComponent(post.userId)}`,
        { signal }
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { id, name } = await response.json();
      return { ...post, author: { id, name } };
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      return { ...post, author: null };
    }
  }));
}
```

### After: declarative enrichment

Keep the existing parent-data loading logic and replace only the repetitive API enrichment layer:

```js
const { combining } = require("including");

function enrichPosts(posts, signal) {
  return combining(posts, {
    signal,
    includes: [{
      model: "author",
      method: "GET",
      url: "https://jsonplaceholder.typicode.com/users/$1",
      params: ["userId"],
      selects: ["id", "name"],
      default: null,
    }],
  });
}
```

Both versions give each post an author containing `id` and `name`, or `null` when the value is empty or the lookup fails. Neither changes the input rows. They still differ in two ways: the before version encodes `userId` with `encodeURIComponent` and `including` does not (see [Security](#security)), and the after version applies the default 120000 ms `timeout` per request. Check these differences against your legacy code before replacing it.

If the parent records are already available, prefer `combining()` over fetching them again with `including()`. If they must be fetched from an HTTP endpoint, use `including()` with a top-level `list`.

### Refactoring workflow

1. Identify an endpoint that contains repetitive REST API fetching and joining, rather than domain logic or transactions.
2. Capture the existing response contract, request count, failure behavior and authorization boundaries in regression tests.
3. Map parent keys, upstream filter parameters, response paths and expected one-to-one or one-to-many relationships.
4. Convert the composition logic to `including()` or `combining()`, using the correct join mode.
5. Verify normal and empty results, duplicate IDs, missing relations, failures, timeouts and cancellation. Do not batch unless the upstream endpoint supports it or a bounded full-list lookup is deliberately chosen.
6. Compare behavior and performance, review the change, and migrate one endpoint at a time.

Keep business rules, permission checks, transactions and public error contracts in the application. Do not silently turn a required dependency into an optional one just because an include has a default.

### Prompt for an AI coding agent

Install `including`, then provide this README to your coding agent. npm ships it with the package at `node_modules/including/README.md`.

```text
Read the README for the installed version of the including npm library.

Analyze this Node.js codebase and identify legacy REST API composition
that can be refactored using including or combining.

1. First map the current requests, data relationships, error behavior,
   response contract, authentication and cancellation behavior.
2. Propose a small refactor for one endpoint. Preserve business rules,
   authorization, response shape, ordering and error semantics.
3. Use combining when parent data already exists. Use including when
   parent data must be fetched from HTTP endpoints.
4. Use params for per-row URL lookups, each for per-row filters,
   and on/foreign/local for compatible batch endpoints.
5. Keep join keys available until matching is complete. Do not invent
   API options or assume that upstream endpoints support batch filters.
6. Never accept arbitrary request URLs or composition configs from clients.
   Forward credentials only to trusted services that need them.
7. Add or update regression tests for success, missing data, errors,
   timeouts, cancellation and request counts. Run the tests.
8. Report behavior changes, trade-offs and any assumptions that remain.
   Do not claim equivalence without evidence.
```

### What to measure before and after

| Metric | What to check |
| --- | --- |
| Response contract | Same shape, types, ordering and error behavior where required |
| Repeated orchestration | Fewer custom fetch, matching and merge implementations |
| Complexity | Less imperative branching and nesting in application code |
| HTTP requests | Actual counts under the same input and upstream fixture |
| Latency and resources | p50/p95 latency, memory, and upstream load |
| Regression tests | Equivalent behavior for normal and failure cases |

A successful refactor may not reduce every metric. The aim is a maintainable data composition layer, not a claim that the library automatically makes all endpoints faster or smaller.

<a id="errors"></a>

<a id="errors-and-cancellation"></a>

## Errors and fallbacks

| Situation | Result |
| --- | --- |
| Invalid configuration | The call rejects with `IncludingConfigError` before sending requests |
| Top-level HTTP or network failure | The affected model returns `buildError()` if supplied, otherwise `{ isError: true, error }` |
| Response processing fails | The affected model returns `{ error }` |
| An include's request fails | That field uses `buildError()` if supplied, otherwise `default` or `null` |
| A branch's request fails | Its result carries `{ error }` |
| Caller aborts the shared signal | That call rejects with the signal's reason and cancels its in-flight requests |

`timeout` applies per HTTP request. See [request cancellation](#request-cancellation) to stop a whole call. Give each incoming request its own controller when callers need independent cancellation. Record selected fields such as model, method, and status in `onError`. URLs, headers, and bodies can contain credentials or personal data.

### Include fallbacks

Version 0.1.2 adds the following options. Both builders must return values synchronously. For example, suppose the users service returns `{ data: [...] }` and uses a 404 with `{ data: [] }` for an empty search.

```js
const rows = await combining([{ userId: 7 }, { userId: 8 }], {
  includes: [{
    model: "author", method: "GET", url: API + "/users",
    on: "userId", foreign: "id", local: "id", at: "data",
    acceptStatusCodes: [404],
    buildDefault: () => ({ state: "missing" }),
    buildError: () => ({ state: "unavailable" }),
  }],
});
```

If only user 7 matches, only the second row receives the missing value. A 404 with an empty list gives both rows the missing value. A 503 triggers `onError` and one `buildError()` for the batch. Each row receives the fallback. These synchronous, zero-argument builders supply final values, so return only fields safe to expose. The library does not project their output through `selects` or `excludes`.

- A batch target with a null ID, an empty ID list, an empty response body or a null extracted value can use `buildDefault()`. A missing `on` path has no destination and stays untouched. Partial list matches keep just the matched rows in response order.
- `buildError()` also works for per-row `each` and `params` requests. Skipped per-row requests use the existing empty-value rules. Cancellation, mapping errors and exceptions thrown by builders do not invoke `buildError()`. Branches retain their original error shape.
- In `including({ list: [...] })`, set `buildError: () => []` on a list entry to return an empty array for that model if its request fails. The failure still appears in the request log and triggers `onError` and `onDone(error, null)`. An accepted status follows the success path.
- `acceptStatusCodes` is local to each root, include or branch. An accepted response runs the normal success path, including body parsing, extraction, mapping and logging. A batch still expects a list for mapping. An accepted error document with the wrong shape may therefore cause a processing error.

### Required vs. optional dependencies

The default include behavior is useful for optional enrichment, but a successful top-level result does not guarantee that every dependency succeeded. The application must decide whether a missing relation is acceptable. For a required relation, validate the composed response (or track failed required requests with `onError`) and translate the failure into the appropriate public HTTP response. Do not expose internal error objects directly to untrusted clients.

A missing match and an HTTP failure may produce similar output. Use `onError` and domain-aware checks when the distinction matters.

## Production considerations

`including` is an API composition layer, not a complete production gateway. Its performance and resource usage depend on the shape of your configuration and the behavior of upstream services.

| Concern | Guidance |
| --- | --- |
| Concurrency | The application controls the load on each service. See [Controlling concurrency](#controlling-concurrency) for pagination and chunking. |
| Timeouts | `timeout` is per HTTP request (default 120000 ms). Use a shared abort signal for an overall deadline. |
| Batching | Only batch against compatible endpoints; use `duplicate: false` to remove repeated IDs within a batch. |
| Request deduplication | Requests are not deduplicated across entries: two entries with the same URL send two requests. Reusing a config definition is not a cache. |
| URL length and batch size | Respect upstream limits. Split oversized batches at the application level or design an appropriate batch endpoint. |
| Pagination | `at` extracts a response path; it does not fetch further pages. Arrange pagination explicitly. |
| Full-list lookups | A single full-list request can reduce request count but increase payload, memory and matching cost. Avoid unbounded catalogs. |
| Retries and caching | There is no retry and no response cache. A failed request fails once. Define retry, idempotency and cache policies in the application. |
| Observability | Use `onError` and correlation IDs; measure latency, request count and error rates in the application. |
| Public response contracts | Map internal errors to safe application responses; enforce required dependencies and expected types. |

### Join shapes and performance

Prefer batch endpoints that accept a list of IDs. Set `foreign` to the request parameter and `local` to the field on each returned row. Without `local`, matching searches all values in a row, so a field such as `count` can match before the intended ID. Use `at: "data"` when the endpoint returns `{ data: [...] }`.

| Parent data | Include options (URL and method omitted) | Output |
| --- | --- | --- |
| `{ positionId: 123 }` | `{ on: "positionId", model: "position", foreign: "ids", local: "id" }` | `position` holds the first matching row or `null`. |
| `{ personTypeIds: [1, 2] }` | `{ on: "personTypeIds", model: "personTypes", foreign: "ids", local: "id" }` | `personTypes` holds all matching rows in response order, including duplicate rows. No matches gives `[]`. |
| `{ favorites: [{ id: 1, note: "A" }] }` | `{ on: "favorites.id", model: "favorite", foreign: "ids", local: "id" }` | Each matching parent gets `favorites[i].favorite` beside its existing `id` and `note`. |

For repeated scalar lookups with `local`, 0.1.1 builds a temporary index per response. This trades memory for fewer scans. Array IDs still use response-order filtering. Use `duplicate: false` to send each distinct ID once per batch. Use `each` or `params` when the upstream requires one request per row.

Use arrays of scalar IDs or consistently shaped objects for join inputs. Mixed arrays in unrelated JSON fields retain their order and nulls. Literal dotted keys and numeric object keys are preserved as data but cannot serve as join paths. Keep `params` fields within the same array scope.

### Controlling concurrency

`including` starts independent requests concurrently at every level to reduce waiting time. Top-level entries start together. As soon as a parent response is ready, its `includes` and `branches` can start, even while other parents are still loading.

**Your application controls concurrency.** The library has no built-in request limit. When the upstream supports pagination, choose a page size that fits its capacity and finish processing one page before fetching the next. For example, a page of 20 rows with two `each: true` entries can start up to 40 requests at that level if every row has both IDs. Nested requests may overlap with them.

If you already have the rows, process one chunk at a time with `combining()`.

```js
const { combining } = require("including");

// Limit parent rows per chunk. Each row can trigger several requests.
async function combineInChunks(rows, options, size = 20) {
  if (!Number.isInteger(size) || size < 1) throw new RangeError("Expected a positive chunk size");
  const result = [];
  for (let i = 0; i < rows.length; i += size) {
    result.push(...(await combining(rows.slice(i, i + size), options)));
  }
  return result;
}
```

A batched join (`on` + `local`) sends one request per chunk instead of one in total, so use chunks mainly for `params` and `each`. Concurrency across several calls, such as many incoming HTTP requests, needs a limit at the application or gateway level.

### Security

- Keep URL templates, `replaces`, request methods and composition configurations under server-side control. Never let untrusted clients supply arbitrary upstream URLs or executable configuration callbacks.
- Apply an upstream destination allowlist and appropriate network egress controls to mitigate server-side request forgery (SSRF). Validate redirect behavior and protect private and metadata endpoints according to your deployment model.
- Validate route parameters and query input, and encode values you put in a URL yourself.
- `params` values are **not encoded**: the value replaces the whole `$` segment as text. A value such as `a/../admin?x=1` from upstream data changes the path and query of the request (`/items/$1` becomes `/items/admin?x=1`). Use `params` only with trusted fields such as numeric IDs, or validate the values first.
- Shared headers are sent to all configured requests unless overridden. Do not forward credentials indiscriminately across trust boundaries. Use service-specific credentials and restrict the headers each service receives.
- Bound request fan-out, nesting, page sizes and response sizes to avoid request amplification and resource exhaustion. Library cancellation is not a substitute for rate limiting or concurrency controls.
- Do not log authorization headers, tokens, sensitive URL parameters, request bodies or personal data. Prefer selected non-sensitive fields in `onError`.
- Keep authorization, tenant isolation, response filtering and domain validation in the application. A successful join is not an authorization decision.

The library does not enforce these precautions; they belong to the application and the deployment.

## API reference

Unless an example sets its own host, the snippets below use DummyJSON.

```js
const { including } = require("including");
const API = "https://dummyjson.com";
```

### Request options

#### Shared headers, URL placeholders and timeout

`headers`, `replaces` and `timeout` on the `including()` call apply to every request. Entry headers override shared headers case-insensitively. For example, an entry's `authorization` replaces the shared `Authorization` value.

```js
including({
  headers: { Authorization: "Bearer <token>" },
  replaces: { "{api}": "https://dummyjson.com" },
  timeout: 10000, // milliseconds; the default is 120000
  list: [{ model: "todo", method: "GET", url: "{api}/todos/1" }],
});
// { "todo": { "id": 1, "todo": "Do something nice for someone you care about",
//             "completed": false, "userId": 152 } }
```

The token is a placeholder for illustrating header forwarding. Do not send actual credentials to a public example API.

#### Request bodies

For `POST`, `PUT` and `PATCH`, a plain object or array in `body` is sent as JSON. Includes then run on the response:

```js
including({
  list: [
    {
      model: "created",
      method: "POST",
      url: `${API}/posts/add`,
      body: { title: "Hello", userId: 5 },
      includes: [
        {
          model: "author",
          method: "GET",
          url: `${API}/users/$1`,
          params: ["userId"],
          query: { select: "firstName" },
        },
      ],
    },
  ],
});
// { "created": { "id": 252, "title": "Hello", "userId": 5,
//                "author": { "id": 5, "firstName": "Emma" } } }
```

DummyJSON answers write requests without saving anything.

For a child request that isn't `GET` or `DELETE`, the `on` values are sent in the body under `foreign`, not in the query.

#### Computed query, body and headers

`buildQuery`, `buildBody` and `buildHeaders` take the parent data and return the value to send. A returned value replaces the generated query, body or headers instead of merging with them. They apply to batched includes (`on` without `each`).

Here `buildQuery` fetches every product once and leaves the cart's product IDs out of the URL, since DummyJSON would ignore them anyway:

```js
including({
  list: [
    {
      model: "carts",
      method: "GET",
      url: `${API}/carts`,
      query: { limit: 1 },
      at: "carts",
      includes: [
        {
          model: "product",
          method: "GET",
          url: `${API}/products`,
          at: "products",
          on: "products.id", // every line of every cart
          local: "id",
          buildQuery: () => ({ limit: 0, select: "brand,category" }),
        },
      ],
    },
  ],
});
// Each cart line gets its product (products without a brand have no `brand`):
// { "id": 162, "title": "Blue Frock", "quantity": 4, ...,
//   "product": { "id": 162, "category": "tops" } }
```

#### Sessions

A top-level entry can save fields of its response with `sessions`. Child `query` or `body` values can then refer to them with `$name`:

```js
{
  model: "user",
  method: "GET",
  url: `${API}/users/2`,
  sessions: { username: "who" }, // save user.username as the session value "who"
  includes: [
    {
      model: "match",
      method: "GET",
      url: `${API}/users/filter`,
      query: { key: "username", value: "$who" }, // becomes ?value=michaelw
      // ...plus on/params as usual
    },
  ],
}
```

Roots run concurrently and share one session per `including()` call. Give each root a distinct alias. If two roots write the same name, whichever writes last wins. Read saved fields in descendants of the root that sets them. A sibling may run before the value exists.

#### Callbacks

- `onSuccess(err, requestInfo, data)` runs after an entry's HTTP request succeeds. `requestInfo` contains the URL and the options that were sent.
- `onDone(err, data)` runs once a top-level entry finishes. On success it gets `(null, result)`. On failure it gets `(error, null)`.
- `onError(error, request)` runs when an entry's HTTP request fails: a network error, a timeout or a status outside the accepted set. It works on top-level entries, includes and branches, and runs once per failed row for `params` and `each`. `error` has the shape below. `request` holds `model`, `url`, `method`, `query`, `body`, `headers` and `timeout`. The return value of `onError` is ignored. A request skipped for an empty value is not an error.

`onError` receives the following error details. Top-level failures also return them in `{ isError: true, error }` unless you supply `buildError`.

| `error.kind` | When | Other fields |
| --- | --- | --- |
| `"http"` | The response status falls outside `2xx` and `acceptStatusCodes` | `status` (number), `message` (`"HTTP 404"`), `error` (the response body text) |
| `"timeout"` | The `timeout` ran out | `code: "ETIMEDOUT"`, `message` |
| `"network"` | The request could not be sent or read, such as a refused connection | `code` (such as `"ECONNREFUSED"`) when the system gives one, `message` |

`status` is set only for `"http"`. The body in `error.error` and the URL inside `message` can contain personal data or tokens; log selected fields. TypeScript users can import the `IncludingRequestError` type.

Pass `onError` to `including()` or `combining()` to see every failure in the call in one place, after the entry's own `onError`:

```js
const result = await including({
  onError: (error, request) => {
    console.warn("Upstream request failed", {
      model: request.model,
      method: request.method,
      kind: error.kind,
      status: error.status,
      code: error.code,
    });
  },
  list: [
    /* ... */
  ],
});
```

Callbacks are for observing only. An error thrown inside a callback does not change the result.

#### Request log files

While you learn the library or debug a config, set `log` to a folder to see which requests a call sends, in what order and how long each took. Each call writes one JSON file into that folder:

```js
including({
  log: "./logs",   // a relative path starts from the working directory
  list: [/* ... */],
});
```

Logging is on when `log` has a value and off when it is missing or an empty string, so one setting can switch it for the whole app:

```js
// Set INCLUDING_LOG_DIR=./logs while developing; leave it unset in production.
including({ log: process.env.INCLUDING_LOG_DIR, list: [/* ... */] });
```

`combining()` takes the same option. The folder is created if it does not exist. The file is named `<start time>_<including|combining>_<id>.json`, so the files sort by time. A log from the [microservices example](#microservices-example-a-bff-over-internal-services), shortened to the first 5 of 10 requests:

```json
{
  "call": "including",
  "startedAt": "2026-12-11T07:00:42.422Z",
  "totalMs": 147,
  "requestCount": 10,
  "droppedEntries": 0,
  "requests": [
    { "seq": 1, "model": "customer", "method": "GET", "url": "http://localhost:4002/users/1", "startMs": 1, "durationMs": 107, "ok": true, "status": 200 },
    { "seq": 2, "model": "orders", "method": "GET", "url": "http://localhost:4004/orders?userId=1&limit=5", "startMs": 34, "durationMs": 79, "ok": true, "status": 200 },
    { "seq": 3, "model": "missing", "method": "GET", "url": "http://localhost:4002/users/99", "startMs": 38, "durationMs": 84, "ok": false, "status": 404, "kind": "http" },
    { "seq": 4, "model": "province", "method": "GET", "url": "http://localhost:4001/provinces?code[]=50", "startMs": 111, "durationMs": 20, "ok": true, "status": 200 },
    { "seq": 5, "model": "items", "method": "GET", "url": "http://localhost:4004/orders/9001/items", "startMs": 114, "durationMs": 10, "ok": true, "status": 200 }
  ]
}
```

- `seq` is the order the requests started. `startMs` is the time from the start of the call, so requests with close `startMs` values ran in parallel: above, the three top-level entries start together, and the includes start once their parent has answered.
- A failed request has `ok: false` and `kind` (`"http"`, `"timeout"`, `"network"` or `"cancelled"`), plus `status` or `code`.
- The file keeps up to 1,000 requests; `droppedEntries` counts the rest. A file that cannot be written does not change the result of the call.
- URLs are written with their query, which may contain IDs, personal data or tokens. Headers and bodies are not written. Use the log in development, add the folder to `.gitignore`, and keep it off in production, where `onError` with selected fields is the better tool.

### TypeScript

The package includes type declarations, so you don't need a separate `@types` package:

```ts
import { including, combining, type IIncludingParam } from "including";

const config: IIncludingParam = {
  list: [
    {
      model: "post",
      method: "GET",
      url: "https://dummyjson.com/posts/1",
      includes: [
        {
          model: "author",
          method: "GET",
          url: "https://dummyjson.com/users/$1",
          params: ["userId"],
        },
      ],
    },
  ],
};

including(config).then((result) => {
  // `result` is `any`: each key is a `model`, shaped by your API.
  console.log(result.post.author.firstName);
});
```

`IncludeInterface` describes a single entry, if you want to type entries on their own. Type declarations describe the configuration interface; they do not guarantee the runtime shape of upstream responses. Validate or narrow result types where needed.

### Migrating from deprecated Include builders

The three static builders still work. You can replace each call with a plain object in `includes`. For a parent with a `userId` field, choose the example that matches your API.

| Deprecated method | Plain configuration |
| --- | --- |
| `Include.buildIncludeQueryList()` | `{ model: "user", method: "GET", url: "/users", on: "userId", foreign: "id", local: "id" }` |
| `Include.buildIncludeQueryEach()` | `{ model: "user", method: "GET", url: "/users", on: "userId", foreign: "id", each: true }` |
| `Include.buildIncludeQueryEachByParams()` | `{ model: "user", method: "GET", url: "/users/$1", params: ["userId"] }` |

Use your full API URL in place of the example paths. Map `headerIs`, `queryIs` and `bodyIs` to `headers`, `query` and `body`. The callbacks `buildQuery`, `buildBody` and `buildHeaders` remain supported.

### Option reference

#### `including(options)` and `combining(data, options)`

| Option | Type | Description |
| --- | --- | --- |
| `list` | array | Top-level requests. Used by `including` only. |
| `includes` | array | Includes to run on `data`. Used by `combining` only. |
| `headers` | object | Headers for every request. |
| `replaces` | object | Text to replace in every URL, such as `{ "{api}": "https://…" }`. |
| `timeout` | number | Timeout per request in ms. The default is `120000`. |
| `signal` | AbortSignal | Cancels the entire call and its in-flight requests. |
| `onError` | function | `(error, request) => void`, called for every failed request in the call. |
| `log` | string | A folder to write a JSON log of the call's requests to (order and timing). On when set, off when missing or empty. See [Request log files](#request-log-files). |

The function returns a Promise. `including` resolves to `{ [model]: result }`. `combining` resolves to the joined data.

#### Entry options (top-level, `includes` and `branches`)

| Option | Description |
| --- | --- |
| `model` | Required. Use unique names in `list` and across each parent's `includes` and `branches`. Different parents may reuse a name. |
| `url` | Required. The request URL. `$` segments are filled from `params`. |
| `method` | Required. `GET`, `POST`, `PUT`, `PATCH` or `DELETE`. |
| `query` | Query parameters. Arrays become `key[]=a&key[]=b`. |
| `body` | Request body. Plain objects and arrays are sent as JSON. |
| `headers` | Headers merged over the shared headers. |
| `timeout` | Timeout for this request in ms. |
| `params` | Parent fields that fill the URL's `$` segments. Sends one request per parent row. |
| `on` | Parent field holding the join value. Use a dot path for nested fields. |
| `foreign` | Query or body parameter that carries the `on` values. |
| `local` | Field in the child rows to match against `on`. Without it, a scalar field with an equal value can match. Set `local` for an explicit match. |
| `each` | Send one request per `on` value instead of one batched request. |
| `duplicate` | Set `false` to remove duplicate IDs from a batch. The default is `true`. |
| `delimiter` | Send batched values as one joined string, such as `id=1,2,3`. |
| `at` | Path of the response to use before the includes run. |
| `whole` | Keep the whole response even if `at` is set. Includes only. |
| `frame` | Wrap the response as `{ [frame]: response }`. |
| `selects` | Fields to keep. Preserve keys needed for subsequent matching. See the nested example. |
| `excludes` | Fields to remove at the end. |
| `acceptStatusCodes` | Extra HTTP status codes to accept alongside 2xx. Use an array of integers from 100 to 599. |
| `buildDefault` | `() => any`. Called per unmatched batch target with `on` and no `each`. |
| `buildError` | `() => any`. Called once per failed `list[]` or `includes[]` request. Overrides the top-level error result or the include’s `default`. |
| `default` | The static fallback when an include's request fails. The default is `null`. Explicit `false`, `0` and `""` are preserved. |
| `sessions` | Top-level only: `{ responseField: sessionName }`. |
| `includes` | Child requests joined into each row. |
| `branches` | Child requests whose results become a separate list. |
| `buildQuery` | `(parentData) => query`. Replaces the generated query. |
| `buildBody` | `(parentData) => body`. Replaces the generated body. |
| `buildHeaders` | `(parentData) => headers`. Replaces the merged headers. If names differ only in case, the last value wins. |
| `onSuccess` | `(err, requestInfo, data) => void`. |
| `onDone` | `(err, data) => void`. Top-level only. |
| `onError` | `(error, request) => void`. Called when this entry's request fails. |

#### Config checks

Each entry, at any depth, must have a `model`, a `url` and a `method`. These combinations are rejected too:

| Problem | Why |
| --- | --- |
| `selects` together with `excludes` | Choose one field filter per entry to avoid returning unintended fields. |
| Invalid `selects` or `excludes` (checked since 0.1.1) | Supply an array of non-empty field paths, e.g. `["id"]`. |
| Invalid `local` or `foreign` (checked since 0.1.1) | Omit the option or use a non-empty string. |
| `params` together with `on` | `params` sends one request per row with the values in the URL. `on` is not used. |
| `params` together with `each` | `params` already sends one request per row. |
| `each` without `on` | `each` sends the `on` value with each request. |
| More `$` placeholders in `url` than `params` values | `$2` would stay in the URL. Fewer is fine: `params` can send one request per row without putting values in the URL. |
| `params` that is not a non-empty array of field paths | Invalid parameter mapping. |
| `timeout` that is not a positive number, or a callback that is not a function | Invalid option type or value. |

```js
const { including, IncludingConfigError } = require("including");

async function checkConfig() {
  try {
    await including({ list: [{ model: "post", method: "GET" }] });
  } catch (error) {
    if (error instanceof IncludingConfigError) {
      console.error(error.message);
      // Invalid including config:
      // - list[0] ("post"): `url` must be a non-empty string
      console.log(error.issues); // [{ path: "list[0]", model: "post", message: "..." }]
    } else {
      throw error;
    }
  }
}

checkConfig().catch(console.error);
```

<a id="http-requests-and-responses"></a>

### HTTP and join behavior

- Every `2xx` response and any additional status listed in `acceptStatusCodes` counts as success. An empty body gives `null`. A body is parsed as JSON when possible and kept as text otherwise.
- Object and array bodies are JSON-encoded. If you don't set `Content-Type`, it is set to `application/json`.
- `query` is added after any query already in the URL and before the `#fragment`.
- Join values such as `0`, `false` and `""` can match in the matching step. Numbers and strings with the same text match each other, so `1` matches `"1"`.
- `each` and `params` send no request for an empty value (`null`, `""`, `[]` or an array of only those), since it would carry no filter. That row gets `default` if set, otherwise `[]` for an array value and `null` for the rest. `0` and `false` are still sent. A batched join whose rows have no value at all sends no request either. Matching behavior and the decision to send an HTTP request are separate concerns.
- `at` keeps the values `0`, `false` and `""`. A missing path gives `null`.
- With a nested parent field path, every kind of include (batched, `each` and `params`) writes its result next to the matched field: `on: "user.id"` fills `row.user.<model>`.
- When an include or branch writes to an existing field, its result replaces the entire previous value. Fields omitted by `selects` or `excludes` do not carry over from the old value.
- A branch that uses `each` or `params` returns one entry per request, in input order. A failed request appears as an `{ error }` entry.

### Response shaping and matching

Both `selects` and `excludes` preserve array positions, including nested rows. An object with no remaining fields becomes `{}`. An unmatched scalar relation stays `null` unless `buildDefault` is supplied.

Use `at` to extract the relevant portion of an upstream response, `frame` to wrap a result under a named key, `whole` on includes when retaining the original response is needed, and `selects` / `excludes` to project fields. See the cart example for extraction of `{ posts: [...] }` and `{ comments: [...] }`, and the branch use case for framing a list under `data`.

Prefer an explicit `local` key for batch joins. Preserve the fields needed by any nested or subsequent join; do not rely on a projection to remove them before matching. When migrating a legacy endpoint, test one-to-one and one-to-many matches, duplicate child keys, missing keys, no matches, and the output shape for each mode. Avoid assuming that the fallback on HTTP failure defines all successful-but-unmatched cases.

<a id="cancellation-and-logging"></a>

## Request cancellation

Pass an `AbortSignal` to `including({ list, signal })` or `combining(data, { includes, signal })` to cancel the entire call. Aborting stops in-flight requests and prevents further requests from starting. The call rejects with the signal's reason. Cancellation does not trigger the `onError` callback. The `timeout` option still applies to each HTTP request.

### Pass a signal to a reusable query

The [quick start](#quick-start) fetches one post. To reuse the query in an HTTP handler, accept the post ID and an optional signal. Save this version as `post-query.js` for the Express example below.

```js
// post-query.js
const { including } = require("including");

const API = "https://jsonplaceholder.typicode.com";

function getPostWithAuthor(id, signal) {
  return including({
    signal,
    timeout: 3000,
    list: [{
      model: "post",
      method: "GET",
      url: `${API}/posts/${encodeURIComponent(id)}`,
      includes: [{
        model: "author",
        method: "GET",
        url: `${API}/users/$1`,
        params: ["userId"],
        selects: ["id", "name"],
      }],
    }],
  });
}

module.exports = { getPostWithAuthor };

if (require.main === module) {
  getPostWithAuthor(1)
    .then(({ post }) => {
      if (post.error) throw new Error("Could not load the post");
      console.log({ id: post.id, author: post.author });
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
```

Run `node post-query.js`. Here, `post.userId` fills `$1` and the returned user is attached at `result.post.author`.

```js
{ id: 1, author: { id: 1, name: "Leanne Graham" } }
```

## Express.js example

Expose an aggregation endpoint such as `GET /posts/1`. Keep the upstream config on the server, validate the route parameter, and give each incoming request its own `AbortController`. If the connection closes before the response is sent, the handler aborts the upstream requests for that caller.

In an Express project, install `including` and keep `post-query.js` from [the reusable query](#pass-a-signal-to-a-reusable-query) beside this file. In a fresh directory, install both dependencies with `npm install express including`.

```js
// server.js
const express = require("express");
const { getPostWithAuthor } = require("./post-query.js");

const app = express();

app.get("/posts/:id", async (req, res, next) => {
  if (!/^[1-9]\d*$/.test(req.params.id)) {
    return res.status(400).json({ error: "Invalid post ID" });
  }

  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.once("close", onClose);

  try {
    const { post } = await getPostWithAuthor(req.params.id, controller.signal);
    if (controller.signal.aborted) return;

    if (post?.isError && post.error?.status === 404) {
      return res.status(404).json({ error: "Post not found" });
    }
    if (!post || post.error) {
      return res.status(502).json({ error: "Could not load the post" });
    }

    return res.json(post);
  } catch (error) {
    if (!controller.signal.aborted) next(error);
  } finally {
    res.off("close", onClose);
  }
});

app.listen(3000);
```

Run `node server.js` and open [http://localhost:3000/posts/1](http://localhost:3000/posts/1). The route sends a normal post when the author is unavailable. The `author` field will be `null` in that case. Express handles unexpected errors through its [error middleware](https://expressjs.com/en/guide/error-handling.html).

## NestJS example

Install `including` in an existing NestJS app. Put the aggregation config in an injectable service and use a controller to validate route parameters. Here the service translates upstream failures into Nest HTTP exceptions.

```ts
// posts.module.ts
import {
  BadGatewayException,
  BadRequestException,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseIntPipe,
} from "@nestjs/common";
import { including } from "including";

const API = "https://jsonplaceholder.typicode.com";

@Injectable()
export class PostsService {
  async getPost(id: number, signal?: AbortSignal) {
    const { post } = await including({
      signal,
      timeout: 3000,
      list: [{
        model: "post",
        method: "GET",
        url: `${API}/posts/${id}`,
        includes: [{
          model: "author",
          method: "GET",
          url: `${API}/users/$1`,
          params: ["userId"],
          selects: ["id", "name"],
        }],
      }],
    });

    if (post?.isError && post.error?.status === 404) {
      throw new NotFoundException("Post not found");
    }
    if (!post || post.error) {
      throw new BadGatewayException("Could not load the post");
    }
    return post;
  }
}

@Controller("posts")
export class PostsController {
  constructor(private readonly posts: PostsService) {}

  @Get(":id")
  getPost(@Param("id", ParseIntPipe) id: number) {
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new BadRequestException("Invalid post ID");
    }
    return this.posts.getPost(id);
  }
}

@Module({ controllers: [PostsController], providers: [PostsService] })
export class PostsModule {}
```

Import `PostsModule` in your existing `AppModule`, start the app, and call `GET /posts/1`. The controller above leaves cancellation optional. To cancel on disconnect, create a controller per incoming request in the HTTP adapter layer and pass its signal to `PostsService.getPost()`.
See the NestJS guides for [controllers](https://docs.nestjs.com/controllers) and [providers](https://docs.nestjs.com/providers).

## FAQ

**Do I need to change my existing REST APIs?**

No, for compatible existing endpoints. Use `params` for URL lookups and `each` for one-parent filters. Efficient batch filtering may require a new upstream endpoint if the current API does not support multiple IDs.

**Does including replace GraphQL, an ORM or an API gateway?**

No. It composes REST API data inside Node.js and can coexist with those tools. It is not a GraphQL runtime, database query engine or standalone gateway.

**Does it always reduce HTTP requests or latency?**

No. Per-row modes still send per-row requests. Batch joins can reduce requests, but payload sizes, service latency and fan-out affect end-to-end performance.

**Can I use it to refactor a monolith?**

Yes, when the existing application enriches data using REST endpoints. `combining()` can work with parent records that were already loaded from a database or cache.

**Can AI generate a configuration for me?**

Yes, an AI coding agent can use the documented configuration interface as a target for refactoring. Review generated configurations and verify the original behavior with regression tests. The library itself does not require an AI model or an AI service to execute requests.

**Does a failed include always make the parent endpoint fail?**

No. A failed include uses `buildError()`, `default` or `null`. The application decides whether the relationship is required and maps failures to an appropriate response.

## Development

Use Node.js 22 to run the full test suite. The package ships CommonJS and uses `node-fetch` 2.

```sh
npm ci
npm test
npm pack --dry-run
```

`npm test` builds the package and runs the core tests and the local DummyJSON fixture suite. `npm run test:dummyjson:online` and `npm run test:jsonplaceholder` exercise public APIs. The `prepare` script builds `dist/`, which ships in the npm tarball.

### Offline benchmark

Run `npm run benchmark` from a source checkout. To compare two builds, run `npm run benchmark -- /path/to/other/dist` with a built baseline that has its dependencies installed. The script alternates builds, checks output equality and request counts, and reports timings separately from unit tests.

| Scenario | Rows | HTTP calls | 0.1.0 (ms) | 0.1.1 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Scalar batch | 3,000 | 1 | 168.517 | 14.768 |
| Favorites and two other joins | 3,000 | 3 | 222.282 | 33.998 |
| Per-row requests | 2,000 | 2000 | 875.511 | 28.474 |
| Nested batch | 1,000 | 2 | 90.659 | 13.183 |
| Distinct IDs, each supplied twice | 3,000 | 1 | 41.549 | 1.724 |
| Root without children | 10,000 | 1 | 35.254 | 0.097 |

These are median milliseconds on Node.js 22.17.0 from one local comparison, with three warmups and eleven timed runs per build. HTTP responses are in memory. Timings cover the library call and exclude network latency, JSON parsing and the equality check. Production latency depends on your services and payloads.

When changing join behavior, add tests for nested paths, batching, empty input, response projection, partial failures, timeout and cancellation. Public API tests complement local fixtures but should not be the only evidence of deterministic behavior.

<a id="upgrade-010"></a>

## Upgrading from 0.0.27 to 0.1.0

```sh
npm install --save-exact including@0.1.0
```

Check these configurations before deploying. Both `including()` and `combining()` reject the entire call with `IncludingConfigError` before sending HTTP requests if either rule is violated.

1. Give each top-level entry a unique `model`. Under each parent, check `includes` and `branches` together. Different parents can reuse a name.
2. Choose one field filter per entry. For example, replace `selects: ["id", "name"], excludes: ["name"]` with `selects: ["id"]`.

Compare your application's responses against existing fixtures before rollout.

| Case | Expected in 0.1.0 |
| --- | --- |
| An include writes to an existing `profile` | The new value replaces all of `profile`. Choose a separate model name to keep both values. |
| Projecting `name` from `[{"name":"A"},{"id":2},{"name":"C"}]` | The result is `[{"name":"A"},{},{"name":"C"}]`. Missing relations stay `null`. |
| A lookup fails with a configured default | Explicit `false`, `0` and `""` survive. A timeout while reading the body reports `timeout` and `ETIMEDOUT`. |
| Entry and shared headers differ only in case | The entry value wins. In `buildHeaders()`, the last spelling of a repeated name wins. |

The [three deprecated builders](#migrating-from-deprecated-include-builders) still work. Earlier versions could copy `headerIs` into the URL and body. If you passed credentials this way, review historical request logs and rotate any exposed credentials.

For the package itself, report reproducible issues with the installed version, a minimal config, representative sanitized upstream data and expected versus actual output. Never include real credentials or sensitive records.

## Deep nested JSONPlaceholder configuration

This configuration walks ten levels through one JSONPlaceholder domain. Lists stay as arrays, and each nested request uses the ID from the object immediately above it.

```js
const { including } = require("including");
const API = "https://jsonplaceholder.typicode.com";

const result = await including({
  list: [{
    model: "user",
    method: "GET",
    url: `${API}/users/1`,
    includes: [{
      model: "posts",
      method: "GET",
      url: `${API}/users/$1/posts`,
      params: ["id"],
      query: { _limit: 1 },
      includes: [{
        model: "author",
        method: "GET",
        url: `${API}/users/$1`,
        params: ["userId"],
        includes: [{
          model: "todos",
          method: "GET",
          url: `${API}/users/$1/todos`,
          params: ["id"],
          query: { _limit: 1 },
          includes: [{
            model: "owner",
            method: "GET",
            url: `${API}/users/$1`,
            params: ["userId"],
            includes: [{
              model: "albums",
              method: "GET",
              url: `${API}/users/$1/albums`,
              params: ["id"],
              query: { _limit: 1 },
              includes: [{
                model: "curator",
                method: "GET",
                url: `${API}/users/$1`,
                params: ["userId"],
                includes: [{
                  model: "postsAgain",
                  method: "GET",
                  url: `${API}/users/$1/posts`,
                  params: ["id"],
                  query: { _limit: 1 },
                  includes: [{
                    model: "authorAgain",
                    method: "GET",
                    url: `${API}/users/$1`,
                    params: ["userId"],
                    includes: [{
                      model: "todosAgain",
                      method: "GET",
                      url: `${API}/users/$1/todos`,
                      params: ["id"],
                      query: { _limit: 1 },
                      includes: [{
                        model: "ownerAgain",
                        method: "GET",
                        url: `${API}/users/$1`,
                        params: ["userId"],
                      }],
                    }],
                  }],
                }],
              }],
            }],
          }],
        }],
      }],
    }],
  }],
});
```

The resulting shape is `user.posts[].author.todos[].owner.albums[].curator.postsAgain[].authorAgain.todosAgain[].ownerAgain`.

## Example data sources

The examples and local test scenarios use public placeholder APIs for demonstration and testing.

- [JSONPlaceholder](https://jsonplaceholder.typicode.com/) is licensed under the [MIT License](https://github.com/typicode/jsonplaceholder/blob/master/LICENSE).
- [DummyJSON](https://dummyjson.com/) is licensed under the [MIT License](https://github.com/Ovi/DummyJSON/blob/master/LICENSE).

These are third-party services. They are not affiliated with or endorsed by Moonoi Forward Company Limited. Their availability, response data and API behavior are controlled by their respective owners. Do not use these public placeholder APIs as production dependencies.

## License

ISC, as declared in `package.json`.
