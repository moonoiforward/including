/**
 * Flatten nested objects to dot-path keys and rebuild them.
 *
 * `flatten({ a: { b: [1, 2] } })` gives `{ "a.b.0": 1, "a.b.1": 2 }`.
 * `unflatten` reverses it: a path segment that reads as a number creates an
 * array, any other segment creates an object.
 */

type Container = Record<string | number, unknown>;

const DELIMITER = ".";
const hasOwn = (target: object, key: PropertyKey) =>
  Object.prototype.hasOwnProperty.call(target, key);

/** Plain object or array: the only values flatten walks into. */
function isContainer(value: unknown): value is Container {
  const type = Object.prototype.toString.call(value);
  return type === "[object Object]" || type === "[object Array]";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Object.prototype.toString.call(value) === "[object Object]";
}

/** Buffers stay whole: walking them would emit one key per byte. */
function isBuffer(value: unknown): boolean {
  return typeof Buffer !== "undefined" && Buffer.isBuffer(value);
}

/**
 * Empty objects and arrays have no paths below them, so they are kept as
 * leaf values; so are Dates, Buffers and other non-plain objects.
 */
function isWalkable(value: unknown): value is Container {
  return isContainer(value) && !isBuffer(value) && Object.keys(value).length > 0;
}

export function flatten(target: unknown, forJoins = false): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  const walk = (node: Container, prefix: string) => {
    for (const key of Object.keys(node)) {
      // ข้ามชื่อฟิลด์ที่มีจุดหรือเป็นตัวเลขตอนหา ID เพราะอาจสับสนกับ path หรือดัชนีอาร์เรย์
      // ฟิลด์เหล่านี้ยังอยู่ในข้อมูลต้นฉบับที่ใช้สร้างผลลัพธ์
      if (forJoins) {
        if (!key || key.includes(".") || isUnsafeKey(key)) continue;
        if (!Array.isArray(node) && /^\d+$/.test(key)) continue;
      }
      const path = prefix ? prefix + DELIMITER + key : key;
      const value = node[key];
      if (forJoins && Array.isArray(value) && !value.some(isWalkable)) {
        // เก็บชุด ID เช่น [1, 2, 3] ไว้ที่ path เดียว เพื่อให้ batch join จับคู่ได้ทั้งชุด
        output[path] = value.slice();
      } else if (isWalkable(value)) {
        walk(value, path);
      } else {
        output[path] = value;
      }
    }
  };
  if (isContainer(target)) {
    walk(target, "");
  }
  return output;
}

/** A segment that reads as a number is an array index. */
function toSegment(key: string): string | number {
  const index = Number(key);
  return Number.isNaN(index) ? key : index;
}

/** Keys that would reach Object.prototype through assignment. */
function isUnsafeKey(key: string | number): boolean {
  return key === "__proto__";
}

export function unflatten(target: unknown): unknown {
  if (!isPlainObject(target) || isBuffer(target)) {
    return target;
  }

  // A value that is itself a non-empty object or array is spread into paths
  // first, so `{ "a": { "b": 1 } }` and `{ "a.b": 1 }` rebuild the same way.
  const paths: Record<string, unknown> = {};
  for (const key of Object.keys(target)) {
    const value = target[key];
    if (isWalkable(value)) {
      for (const [path, leaf] of Object.entries(flatten(value))) {
        paths[key + DELIMITER + path] = leaf;
      }
    } else {
      paths[key] = value;
    }
  }

  const result: Container = {};
  for (const [path, value] of Object.entries(paths)) {
    const segments = path.split(DELIMITER).map(toSegment);
    if (segments.some(isUnsafeKey)) continue;

    let node: Container = result;
    let isBlocked = false;
    for (let i = 0; i < segments.length - 1; i++) {
      const segment = segments[i];
      const existing = hasOwn(node, segment) ? node[segment] : undefined;
      if (existing == null) {
        // The next segment decides whether this level is an array or an object.
        const child: Container = typeof segments[i + 1] === "number"
          ? ([] as unknown as Container)
          : {};
        node[segment] = child;
        node = child;
      } else if (isContainer(existing)) {
        node = existing;
      } else {
        // A scalar already sits at this path: keep it rather than overwrite.
        isBlocked = true;
        break;
      }
    }
    if (!isBlocked) {
      node[segments[segments.length - 1]] = unflatten(value);
    }
  }
  return result;
}

// ใช้ผลจาก flatten เพื่อค้นหาตำแหน่งเท่านั้น แล้วคัดลอกโครงสร้าง JSON จากต้นฉบับ
// เพื่อรักษาตำแหน่ง null ในอาร์เรย์ผสม และแยกออบเจ็กต์ว่าง {} ออกจากอาร์เรย์ว่าง []
function copyValue(value: any): any {
  if (Array.isArray(value)) return value.map(copyValue);
  if (!isPlainObject(value)) return value;
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (!isUnsafeKey(key)) copy[key] = copyValue(value[key]);
  }
  return copy;
}

export function applyReplacements(data: unknown, replacements: Record<string, unknown>) {
  const output = copyValue(data);
  for (const [path, value] of Object.entries(replacements)) {
    const parts = path.split(DELIMITER);
    if (parts.some(isUnsafeKey)) continue;
    let parent = output;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (!hasOwn(parent, key) || parent[key] == null) {
        parent[key] = /^\d+$/.test(parts[i + 1]) ? [] : {};
      }
      parent = parent[key];
      if (!isContainer(parent)) break;
    }
    // แทนที่ทั้งฟิลด์เพื่อไม่ให้ข้อมูลเก่าที่ถูกตัดออกด้วย selects หรือ excludes ติดกลับมา
    // คัดลอกแยกต่อแถว เพราะหลายแถวอาจจับคู่กับออบเจ็กต์เดียวกันจาก API
    if (isContainer(parent)) parent[parts[parts.length - 1]] = copyValue(value);
  }
  return output;
}
