/**
 * Cursor-based pagination helpers.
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
    /**
     * True only on the final result when pagination stopped because it reached
     * `maxPages` while the upstream still had a cursor (more data available) and
     * the item cap had not been reached — i.e. results were truncated by the
     * page safety valve, not by the item cap.
     */
    hitPageCap?: boolean;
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
