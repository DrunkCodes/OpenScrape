/**
 * In-run deduplication by string key.
 */

export class DedupeSet {
    private readonly seen = new Set<string>();

    has(id: string): boolean {
        return this.seen.has(id);
    }

    add(id: string): boolean {
        if (!id || this.seen.has(id)) return false;
        this.seen.add(id);
        return true;
    }

    get size(): number {
        return this.seen.size;
    }
}
