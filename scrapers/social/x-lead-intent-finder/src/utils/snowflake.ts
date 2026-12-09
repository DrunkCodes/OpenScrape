/**
 * Snowflake (numeric tweet id) comparison for incremental cursors.
 * Tweet ids are monotonically increasing, so a larger id means a newer tweet.
 */

function toBigInt(value: string): bigint | null {
    const clean = value.trim();
    if (!/^\d{1,25}$/.test(clean)) return null;
    try {
        return BigInt(clean);
    } catch {
        return null;
    }
}

/** -1 if a<b, 0 if a==b, 1 if a>b. Falls back to string compare for non-numeric ids. */
export function compareSnowflake(a: string, b: string): number {
    const bigA = toBigInt(a);
    const bigB = toBigInt(b);
    if (bigA !== null && bigB !== null) {
        if (bigA < bigB) return -1;
        if (bigA > bigB) return 1;
        return 0;
    }
    return a.localeCompare(b);
}

/** True when candidate is strictly newer than the floor (or floor is empty). */
export function isNewerSnowflake(candidate: string, sinceId: string): boolean {
    if (!candidate) return false;
    if (!sinceId) return true;
    return compareSnowflake(candidate, sinceId) > 0;
}
