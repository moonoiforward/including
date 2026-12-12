# JSONPlaceholder example (`node:http`)

ตัวอย่าง BFF ที่ใช้เฉพาะ Node.js built-in `node:http` และ `including` ไม่มี Express หรือ framework อื่น

```sh
node examples/jsonplaceholder/server.js
curl http://localhost:3000/posts/1
curl 'http://localhost:3000/users/1/feed?limit=5'
curl -X POST http://localhost:3000/posts -H 'content-type: application/json' -d '{"title":"hello","userId":1}'
```

เคสที่แสดง: nested includes (`post → author → comments → comment author`), query, `default: []`, POST JSON body, error mapping เป็น 404/502 และ `AbortController` ต่อ incoming request

เปลี่ยน upstream ได้ด้วย `JSONPLACEHOLDER_API` และเปลี่ยน port ด้วย `PORT`
