/**
 * Flatten nested objects to dot-path keys and rebuild them.
 *
 * `flatten({ a: { b: [1, 2] } })` gives `{ "a.b.0": 1, "a.b.1": 2 }`.
 * `unflatten` reverses it: a path segment that reads as a number creates an
 * array, any other segment creates an object.
 */
export declare function flatten(target: unknown): Record<string, unknown>;
export declare function unflatten(target: unknown): unknown;
