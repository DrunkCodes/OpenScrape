/**
 * Small helpers shared across the Actor.
 */

/** Pauses for a moment between items (keeps runs steady). */
export function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A short, randomized pause — steadier than a fixed one. */
export function pacing(minMs: number, maxMs: number): Promise<void> {
    return sleep(minMs + Math.floor(Math.random() * Math.max(1, maxMs - minMs)));
}

/** Parses a positive integer, falling back when the value is absent or invalid. */
export function positiveInt(value: unknown, fallback: number): number {
    const num = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(1, Math.floor(num));
}

/** Parses an optional bounded number (returns `null` when absent or invalid). */
export function optionalNumber(value: unknown, min: number, max: number): number | null {
    if (value === null || value === undefined || value === '') return null;
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(num)) return null;
    return Math.min(Math.max(num, min), max);
}

/** Trims, drops empties, and removes duplicates while keeping order. */
export function cleanList(values: unknown): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    const push = (raw: unknown) => {
        const value = String(raw ?? '').trim();
        if (!value) return;
        const key = value.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        out.push(value);
    };
    if (Array.isArray(values)) {
        for (const value of values) push(value);
    } else if (typeof values === 'string') {
        // A single string is treated as one location; only line breaks split.
        for (const part of values.split(/\r?\n/)) push(part);
    }
    return out;
}

/** Keeps only the values that are part of the allowed set. */
export function onlyAllowed<T extends string>(values: unknown, allowed: readonly T[]): T[] {
    if (!Array.isArray(values)) return [];
    const set = new Set<string>(allowed);
    return values
        .map((value) => String(value ?? '').trim().toLowerCase())
        .filter((value): value is T => set.has(value))
        .filter((value, index, all) => all.indexOf(value) === index);
}
