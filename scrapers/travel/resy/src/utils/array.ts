/** Small helpers for reading deeply nested, position-indexed payloads defensively. */

/**
 * Walk a chain of array indexes. Returns `undefined` the moment the chain
 * leaves an array, runs past the end, or hits a null hole — so callers never
 * have to guard intermediate steps.
 */
export function getNth<T = unknown>(value: unknown, ...indexes: number[]): T | undefined {
    let current: unknown = value;
    for (const index of indexes) {
        if (!Array.isArray(current) || index >= current.length || current[index] == null) return undefined;
        current = current[index];
    }
    return current as T;
}

/** Coerce an array of primitives to trimmed non-empty strings. */
export function toStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.map((item) => String(item)).filter((item) => item.trim() !== '');
}

/** Some payloads carry a guard prefix before the JSON body. */
export function stripPayloadPrefix(body: string): string {
    return body.replace(/^\)\]\}'\s*/, '').trim();
}
