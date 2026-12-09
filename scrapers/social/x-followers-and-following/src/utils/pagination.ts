/**
 * Cursor-based pagination helpers — paginate fully until cap or empty cursor.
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
