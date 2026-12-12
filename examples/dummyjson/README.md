# DummyJSON example (`node:http`)

ตัวอย่าง API composition ที่ใช้เฉพาะ Node.js built-in `node:http` และ `including` ไม่มี NestJS หรือ Express

```sh
node examples/dummyjson/server.js
curl http://localhost:3001/users/1/overview
curl http://localhost:3001/users/1/carts
curl 'http://localhost:3001/products/search?q=phone'
curl -X POST http://localhost:3001/carts/enrich -H 'content-type: application/json' -d '{"products":[{"id":1,"quantity":2}]}'
```

เคสที่แสดง: dashboard แบบ nested (`user → posts`, `todos`, `carts`), batch join product ด้วย `on` + `local` + `foreign`, `combining()` enrichment, category join, `select`, `at`, `default`, error mapping และ cancellation

เปลี่ยน upstream ได้ด้วย `DUMMYJSON_API` และเปลี่ยน port ด้วย `PORT`
