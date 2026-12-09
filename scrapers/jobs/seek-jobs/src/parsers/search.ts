import type { ParsedSearchPage, SeekSearchResponse } from '../types.js';
import { SEARCH_PAGE_SIZE } from '../utils/seekClient.js';

export function parseSearchResponse(payload: SeekSearchResponse): ParsedSearchPage {
    const jobs = Array.isArray(payload.data) ? payload.data.filter((job) => job.id) : [];
    const totalCount = typeof payload.totalCount === 'number' ? payload.totalCount : null;

    return {
        jobs,
        totalCount,
        pageSize: jobs.length > 0 ? jobs.length : SEARCH_PAGE_SIZE,
    };
}