/**
 * In-run de-duplication by string key.
 */

export class DedupeSet {
    private readonly seen = new Set<string>();

    has(key: string): boolean {
        return this.seen.has(key);
    }

    add(key: string): boolean {
        if (!key || this.seen.has(key)) return false;
        this.seen.add(key);
        return true;
    }

    get size(): number {
        return this.seen.size;
    }
}
