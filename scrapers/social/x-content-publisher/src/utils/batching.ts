/**
 * Small array helpers (reused from the read Actor).
 */

export function chunkArray<T>(items: T[], size: number): T[][] {
    if (size <= 0) throw new Error('chunk size must be positive');
    const out: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
        out.push(items.slice(i, i + size));
    }
    return out;
}

export function uniqueStrings(values: (string | undefined | null)[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of values) {
        if (raw === undefined || raw === null) continue;
        const v = String(raw).trim();
        if (!v || seen.has(v)) continue;
        seen.add(v);
        out.push(v);
    }
    return out;
}

export function stripAt(username: string): string {
    return username.trim().replace(/^@+/, '');
}

export function joinCsv(values: string[]): string {
    return values.join(',');
}
