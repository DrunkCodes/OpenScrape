import type { ReedSearchJob, SearchPageResult } from '../types.js';
import { extractPageProps } from './nextData.js';

interface SearchPageProps {
    searchResults?: {
        count?: number;
        jobs?: ReedSearchJob[];
    };
    criteria?: {
        pageno?: number;
    };
}

export const REED_PAGE_SIZE = 25;

export function parseSearchPage(html: string): SearchPageResult {
    const pageProps = extractPageProps<SearchPageProps>(html);
    const jobs = pageProps?.searchResults?.jobs ?? [];
    const count = pageProps?.searchResults?.count ?? 0;
    const pageNo = pageProps?.criteria?.pageno ?? 1;

    return {
        count,
        jobs,
        pageNo,
        pageSize: jobs.length || REED_PAGE_SIZE,
    };
}