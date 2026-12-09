/**
 * Cursor-based pagination — paginate fully until cap or empty cursor.
 */

import type { PaginationResult } from '../types.js';

export interface PaginateOptions {
    /** Hard item cap for this pagination loop. */
    maxItems: number;
    /** Max cursor pages (safety valve; default high). */
    maxPages?: number;
}

export interface PaginateState {
    count: number;
    pages: number;
}

/**
 * Collect all items from a cursor-paginated endpoint.
 * `fetchPage` should retry 429/5xx internally (via apiClient).
 */
export async function paginateAll<T>(
    fetchPage: (cursor: string | undefined) => Promise<PaginationResult<T>>,
    options: PaginateOptions,
    onItem?: (item: T, state: PaginateState) => boolean | void,
): Promise<{ items: T[]; state: PaginateState }> {
    const maxPages = options.maxPages ?? 10_000;
    const items: T[] = [];
    let cursor: string | undefined;
    let pages = 0;
    let count = 0;

    do {
        const res = await fetchPage(cursor);
        const pageItems = Array.isArray(res.data) ? res.data : [];
        for (const item of pageItems) {
            if (count >= options.maxItems) {
                return { items, state: { count, pages } };
            }
            const stop = onItem?.(item, { count, pages });
            items.push(item);
            count++;
            if (stop === false) {
                return { items, state: { count, pages } };
            }
        }
        cursor = res.pagination?.nextCursor ?? undefined;
        if (cursor === '') cursor = undefined;
        pages++;
    } while (cursor && pages < maxPages && count < options.maxItems);

    return { items, state: { count, pages } };
}

export function normalizePaginationPayload(payload: unknown): PaginationResult {
    if (!payload || typeof payload !== 'object') {
        return { data: [] };
    }
    const obj = payload as Record<string, unknown>;
    const data = Array.isArray(obj.data) ? obj.data : [];
    const paginationRaw = obj.pagination;
    if (!paginationRaw || typeof paginationRaw !== 'object') {
        return { data };
    }
    const pagination = paginationRaw as Record<string, unknown>;
    return {
        data,
        pagination: {
            nextCursor:
                typeof pagination.nextCursor === 'string'
                    ? pagination.nextCursor
                    : (pagination.nextCursor as string | null | undefined) ?? null,
            prevCursor:
                typeof pagination.prevCursor === 'string'
                    ? pagination.prevCursor
                    : (pagination.prevCursor as string | null | undefined) ?? null,
        },
    };
}
