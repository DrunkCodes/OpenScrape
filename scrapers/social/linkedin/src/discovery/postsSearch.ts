import type { DiscoveryQuery } from './queryPlanner.js';
import {
    expandAlphabetQueriesGeneric,
    expandLocationAliases,
    norm,
    pushUnique,
    quote,
} from './queryCommon.js';

/** LinkedIn content search filters — mirrors LinkedIn post/content search. */
export interface PostsSearchFilters {
    keywords: string;
    location?: string;
    author?: string;
    company?: string;
    topic?: string;
    datePosted?: 'any' | 'month' | 'week' | 'day';
    sort?: 'relevance' | 'date';
}

export function buildPostsFilters(
    keywords: string,
    partial?: Partial<PostsSearchFilters>,
    defaultLocation?: string,
): PostsSearchFilters {
    return {
        keywords: norm(partial?.keywords || keywords),
        location: norm(partial?.location ?? defaultLocation),
        author: norm(partial?.author),
        company: norm(partial?.company),
        topic: norm(partial?.topic),
        datePosted: partial?.datePosted,
        sort: partial?.sort,
    };
}

export function planPostsQueries(filters: PostsSearchFilters, targetCount: number): DiscoveryQuery[] {
    const out: DiscoveryQuery[] = [];
    const kw = norm(filters.keywords);
    const topic = norm(filters.topic);
    const loc = norm(filters.location);
    const author = norm(filters.author);
    const company = norm(filters.company);
    const terms = norm([kw, topic].filter(Boolean).join(' '));

    const sitePosts = 'site:linkedin.com/posts';
    const siteFeed = 'site:linkedin.com/feed/update';

    const core = [quote(terms), author ? quote(author) : '', company ? quote(company) : '', loc ? quote(loc) : '']
        .filter(Boolean)
        .join(' ');

    if (core) {
        pushUnique(out, `${sitePosts} ${core}`, 'posts-all-filters', 1);
        pushUnique(out, `${siteFeed} ${core}`, 'feed-all-filters', 2);
    }

    if (terms && company) {
        pushUnique(out, `${sitePosts} ${quote(terms)} ${quote(company)}`, 'posts-company', 3);
    }
    if (terms && author) {
        pushUnique(out, `${sitePosts} ${quote(terms)} ${quote(author)}`, 'posts-author', 4);
    }
    if (terms && loc) {
        pushUnique(out, `${sitePosts} ${quote(terms)} "${loc}"`, 'posts-loc', 5);
        pushUnique(out, `"${terms}" "${loc}" linkedin post`, 'natural-post-loc', 6);
    }
    if (terms) {
        const dateHint =
            filters.datePosted === 'day'
                ? 'past 24 hours'
                : filters.datePosted === 'week'
                  ? 'past week'
                  : filters.datePosted === 'month'
                    ? 'past month'
                    : '';
        const sortHint = filters.sort === 'date' ? 'recent' : '';
        const extras = [dateHint, sortHint].filter(Boolean).join(' ');
        pushUnique(out, `${sitePosts} ${quote(terms)} ${extras}`.trim(), 'posts-keywords', 7);
        pushUnique(out, `${quote(terms)} linkedin post ${extras}`.trim(), 'natural-post', 8);
    }

    if (targetCount > 50 && loc) {
        expandLocationAliases(out, sitePosts, terms, loc, company, 30);
    }

    return out.sort((a, b) => a.priority - b.priority);
}

export function expandPostsAlphabetQueries(
    filters: PostsSearchFilters,
    targetCount: number,
    currentCount: number,
): DiscoveryQuery[] {
    const base = [norm(filters.keywords || filters.topic), norm(filters.company), norm(filters.location)];
    const posts = expandAlphabetQueriesGeneric('site:linkedin.com/posts', base, targetCount, currentCount);
    const feed = expandAlphabetQueriesGeneric('site:linkedin.com/feed/update', base, targetCount, currentCount);
    return [...posts, ...feed].sort((a, b) => a.priority - b.priority);
}
