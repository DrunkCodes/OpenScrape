/**
 * Tweet IDs are numeric snowflake IDs: they are time-ordered and can exceed
 * Number.MAX_SAFE_INTEGER, so they MUST be compared as BigInt, never as Number
 * (precision loss) and never as strings (lexical order is wrong for varying
 * lengths, e.g. "9" > "10" as strings).
 */

/** Parse a tweet id into a BigInt, or null if it is not a plain decimal id. */
export function toSnowflake(id: string | null | undefined): bigint | null {
    if (id === null || id === undefined) return null;
    const trimmed = String(id).trim();
    if (!/^\d+$/.test(trimmed)) return null;
    try {
        return BigInt(trimmed);
    } catch {
        return null;
    }
}

/** True when `id` is strictly newer (numerically greater) than `reference`. */
export function isNewerThan(id: string | null, reference: bigint | null): boolean {
    if (reference === null) return true;
    const value = toSnowflake(id);
    if (value === null) return false;
    return value > reference;
}

/** Return the larger of two snowflake ids (as BigInt), tolerating nulls. */
export function maxSnowflake(a: bigint | null, b: string | null): bigint | null {
    const bVal = toSnowflake(b);
    if (a === null) return bVal;
    if (bVal === null) return a;
    return bVal > a ? bVal : a;
}
