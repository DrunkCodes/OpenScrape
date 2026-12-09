export interface ListingPage<T> {
    items: T[];
    after: string | null;
}

export interface PaginateOptions {
    targetCount: number;
    pageSize?: number;
    maxPages?: number;
    after?: string;
}

export function clampPageSize(requested: number, pageSize = 100): number {
    return Math.min(Math.max(requested, 1), pageSize);
}

/**
 * Streams a paginated Reddit listing page-by-page. Each page's items are handed
 * to `onItems` as soon as they are fetched, so records can be pushed to the
 * dataset immediately instead of being buffered in memory. Returns the total
 * number of items emitted. Keeps memory flat even for very large, long runs.
 */
export async function paginateListing<T>(
    fetchPage: (after: string | undefined, limit: number) => Promise<ListingPage<T>>,
    options: PaginateOptions,
    onItems: (items: T[]) => Promise<void>,
): Promise<number> {
    const pageSize = clampPageSize(options.pageSize ?? 100);
    const maxPages = options.maxPages ?? Math.ceil(options.targetCount / pageSize) + 5;
    let emitted = 0;
    let after: string | undefined = options.after || undefined;
    let pages = 0;

    while (emitted < options.targetCount && pages < maxPages) {
        const remaining = options.targetCount - emitted;
        const limit = Math.min(pageSize, remaining);
        const page = await fetchPage(after, limit);
        if (!page.items.length) break;

        const slice = page.items.length > remaining ? page.items.slice(0, remaining) : page.items;
        if (slice.length) {
            await onItems(slice);
            emitted += slice.length;
        }

        if (!page.after) break;
        after = page.after;
        pages += 1;
    }

    return emitted;
}

export function extractListingChildren<T>(payload: RedditListingResponse, mapItem: (raw: RedditThing) => T | null): ListingPage<T> {
    const listing = payload.data;
    const items: T[] = [];

    for (const child of listing?.children ?? []) {
        const mapped = mapItem(child);
        if (mapped) items.push(mapped);
    }

    return {
        items,
        after: listing?.after ?? null,
    };
}

export interface RedditThing {
    kind: string;
    data: Record<string, unknown>;
}

export interface RedditListingData {
    after?: string | null;
    before?: string | null;
    children?: RedditThing[];
}

export interface RedditListingResponse {
    kind: string;
    data: RedditListingData;
}

export function isListingResponse(value: unknown): value is RedditListingResponse {
    return Boolean(value && typeof value === 'object' && (value as RedditListingResponse).kind === 'Listing');
}
