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
export function toQueryString(query: unknown): string {
  const parts: string[] = [];
  appendPairs(parts, query, "");
  return parts.filter((part) => part !== "").join("&");
}

function appendPairs(parts: string[], value: unknown, prefix: string): void {
  if (value === null || value === undefined || typeof value === "function") {
    return;
  }
  if (typeof value === "object") {
    const isArray = Array.isArray(value);
    for (const key of Object.keys(value)) {
      const item = (value as Record<string, unknown>)[key];
      if (item == null || typeof item === "function") continue;
      // Array items nested inside objects keep their index so their fields
      // stay grouped: `list[0][id]=1`. Scalar array items use `[]`.
      const path = !prefix ? key : `${prefix}[${key}]`;
      if (typeof item === "object") {
        appendPairs(parts, item, path);
      } else if (isArray) {
        parts.push(prefix ? `${prefix}[]=${encode(item)}` : encode(item));
      } else {
        parts.push(`${path}=${encode(item)}`);
      }
    }
    return;
  }
  parts.push(encode(value));
}

function encode(value: unknown): string {
  return encodeURIComponent(String(value));
}
