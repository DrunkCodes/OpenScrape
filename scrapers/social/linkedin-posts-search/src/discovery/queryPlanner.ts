import type { LinkedInKind } from './extract.js';
import type { PostsSearchFilters } from './postsSearch.js';
import { planPostsQueries } from './postsSearch.js';

export interface DiscoveryQuery {
    text: string;
    source: string;
    priority: number;
}

export interface EntitySearchFilters {
    posts?: Partial<PostsSearchFilters>;
}

/**
 * Build search query variants — ordered by expected hit rate (best first).
 */
export function planQueries(
    userQuery: string,
    kind: LinkedInKind,
    location?: string,
    filters?: EntitySearchFilters,
    targetCount = 25,
): DiscoveryQuery[] {
    if (kind === 'posts' && filters?.posts) {
        return planPostsQueries(
            {
                keywords: filters.posts.keywords ?? userQuery,
                location: filters.posts.location ?? location,
                author: filters.posts.author,
                company: filters.posts.company,
                topic: filters.posts.topic,
                datePosted: filters.posts.datePosted,
                sort: filters.posts.sort,
            },
            targetCount,
        );
    }

    const q = userQuery.trim();
    const loc = (location ?? '').trim();
    const out: DiscoveryQuery[] = [];

    const push = (text: string, source: string, priority: number) => {
        const t = text.replace(/\s+/g, ' ').trim();
        if (t && !out.some((x) => x.text === t)) out.push({ text: t, source, priority });
    };

    push(`site:linkedin.com/posts ${q}${loc ? ` ${loc}` : ''}`, 'site', 1);
    push(`site:linkedin.com/posts "${q}"${loc ? ` "${loc}"` : ''}`, 'site-quoted', 2);
    push(`${q}${loc ? ` ${loc}` : ''} linkedin.com/posts`, 'natural', 3);
    if (loc) push(`site:linkedin.com/posts ${q} "${loc}"`, 'site-loc', 4);
    push(`site:linkedin.com/feed/update ${q}`, 'feed-update', 5);

    return out.sort((a, b) => a.priority - b.priority);
}

export function primaryQuery(userQuery: string, kind: LinkedInKind, location?: string): DiscoveryQuery {
    return planQueries(userQuery, kind, location)[0];
}