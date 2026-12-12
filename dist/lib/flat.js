"use strict";
/**
 * Flatten nested objects to dot-path keys and rebuild them.
 *
 * `flatten({ a: { b: [1, 2] } })` gives `{ "a.b.0": 1, "a.b.1": 2 }`.
 * `unflatten` reverses it: a path segment that reads as a number creates an
 * array, any other segment creates an object.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.unflatten = exports.flatten = void 0;
const DELIMITER = ".";
const hasOwn = (target, key) => Object.prototype.hasOwnProperty.call(target, key);
/** Plain object or array: the only values flatten walks into. */
function isContainer(value) {
    const type = Object.prototype.toString.call(value);
    return type === "[object Object]" || type === "[object Array]";
}
function isPlainObject(value) {
    return Object.prototype.toString.call(value) === "[object Object]";
}
/** Buffers stay whole: walking them would emit one key per byte. */
function isBuffer(value) {
    return typeof Buffer !== "undefined" && Buffer.isBuffer(value);
}
/**
 * Empty objects and arrays have no paths below them, so they are kept as
 * leaf values; so are Dates, Buffers and other non-plain objects.
 */
function isWalkable(value) {
    return isContainer(value) && !isBuffer(value) && Object.keys(value).length > 0;
}
function flatten(target) {
    const output = {};
    const walk = (node, prefix) => {
        for (const key of Object.keys(node)) {
            const path = prefix ? prefix + DELIMITER + key : key;
            const value = node[key];
            if (isWalkable(value)) {
                walk(value, path);
            }
            else {
                output[path] = value;
            }
        }
    };
    if (isContainer(target)) {
        walk(target, "");
    }
    return output;
}
exports.flatten = flatten;
/** A segment that reads as a number is an array index. */
function toSegment(key) {
    const index = Number(key);
    return Number.isNaN(index) ? key : index;
}
/** Keys that would reach Object.prototype through assignment. */
function isUnsafeKey(key) {
    return key === "__proto__";
}
function unflatten(target) {
    if (!isPlainObject(target) || isBuffer(target)) {
        return target;
    }
    // A value that is itself a non-empty object or array is spread into paths
    // first, so `{ "a": { "b": 1 } }` and `{ "a.b": 1 }` rebuild the same way.
    const paths = {};
    for (const key of Object.keys(target)) {
        const value = target[key];
        if (isWalkable(value)) {
            for (const [path, leaf] of Object.entries(flatten(value))) {
                paths[key + DELIMITER + path] = leaf;
            }
        }
        else {
            paths[key] = value;
        }
    }
    const result = {};
    for (const [path, value] of Object.entries(paths)) {
        const segments = path.split(DELIMITER).map(toSegment);
        if (segments.some(isUnsafeKey))
            continue;
        let node = result;
        let isBlocked = false;
        for (let i = 0; i < segments.length - 1; i++) {
            const segment = segments[i];
            const existing = hasOwn(node, segment) ? node[segment] : undefined;
            if (existing == null) {
                // The next segment decides whether this level is an array or an object.
                const child = typeof segments[i + 1] === "number"
                    ? []
                    : {};
                node[segment] = child;
                node = child;
            }
            else if (isContainer(existing)) {
                node = existing;
            }
            else {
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
exports.unflatten = unflatten;
