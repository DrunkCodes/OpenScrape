/**
 * Stream items from cursor-paginated endpoints — no in-memory accumulation, so
 * huge lists stay memory-light.
 */

import type { PaginationResult } from '../types.js';
import type { PaginateOptions, PaginateState } from './pagination.js';
import { normalizePaginationPayload } from './pagination.js';

export type { PaginateOptions, PaginateState };

/**
 * Invoke `onItem` for each row as pages arrive. Return `false` from `onItem`
 * to stop early.
 */
export async function paginateStream<T>(
    fetchPage: (cursor: string | undefined) => Promise<PaginationResult<T>>,
    options: PaginateOptions,
    onItem: (item: T, state: PaginateState) => Promise<boolean | void> | boolean | void,
): Promise<PaginateState> {
    const maxPages = options.maxPages ?? 10_000;
    let cursor: string | undefined;
    let pages = 0;
    let count = 0;

    do {
        const res = await fetchPage(cursor);
        const pageItems = Array.isArray(res.data) ? res.data : [];
        for (const item of pageItems) {
            if (count >= options.maxItems) {
                return { count, pages };
            }
            const stop = await onItem(item, { count, pages });
            count++;
            if (stop === false) {
                return { count, pages };
            }
        }
        cursor = res.pagination?.nextCursor ?? undefined;
        if (cursor === '') cursor = undefined;
        pages++;
    } while (cursor && pages < maxPages && count < options.maxItems);

    // Distinguish "no more data" from "stopped by the page safety valve".
    const hitPageCap = Boolean(cursor) && pages >= maxPages && count < options.maxItems;
    return { count, pages, hitPageCap };
}

/** Wrap raw API JSON into a PaginationResult, then stream it. */
export async function paginateStreamFromPayload<T>(
    fetchPayload: (cursor: string | undefined) => Promise<unknown>,
    options: PaginateOptions,
    onItem: (item: T, state: PaginateState) => Promise<boolean | void> | boolean | void,
): Promise<PaginateState> {
    return paginateStream<T>(
        async (cursor) => {
            const payload = await fetchPayload(cursor);
            return normalizePaginationPayload(payload) as PaginationResult<T>;
        },
        options,
        onItem,
    );
}
