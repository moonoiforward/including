/**
 * Build a URL query string from an object.
 *
 * - `{ id: 1, q: "a b" }` → `id=1&q=a%20b`
 * - Arrays use brackets: `{ id: [1, 2] }` → `id[]=1&id[]=2`
 * - Nested objects use bracket paths: `{ page: { size: 20 } }` → `page[size]=20`
 * - `undefined`, `null`, functions and empty arrays or objects are left out.
 *
 * Values are percent-encoded. Keys are written as given.
 */
export declare function toQueryString(query: unknown): string;
