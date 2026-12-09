import type { LinkedInKind } from './extract.js';
import type { PeopleSearchFilters } from './peopleSearch.js';
import { planPeopleQueries } from './peopleSearch.js';
import type { CompanySearchFilters } from './companySearch.js';
import { planCompanyQueries } from './companySearch.js';
import type { PostsSearchFilters } from './postsSearch.js';
import { planPostsQueries } from './postsSearch.js';

export interface DiscoveryQuery {
    text: string;
    source: string;
    priority: number;
}

export interface EntitySearchFilters {
    people?: Partial<PeopleSearchFilters>;
    company?: Partial<CompanySearchFilters>;
    posts?: Partial<PostsSearchFilters>;
}

/**
 * Build search query variants — ordered by expected hit rate (best first).
 * Entity-specific planners mirror LinkedIn UI filters.
 */
export function planQueries(
    userQuery: string,
    kind: LinkedInKind,
    location?: string,
    filters?: EntitySearchFilters,
    targetCount = 25,
): DiscoveryQuery[] {
    if (kind === 'in' && filters?.people) {
        return planPeopleQueries(
            {
                keywords: filters.people.keywords ?? userQuery,
                location: filters.people.location ?? location,
                currentCompany: filters.people.currentCompany,
                pastCompany: filters.people.pastCompany,
                title: filters.people.title,
                industry: filters.people.industry,
                school: filters.people.school,
            },
            targetCount,
        );
    }

    if (kind === 'company' && filters?.company) {
        return planCompanyQueries(
            {
                keywords: filters.company.keywords ?? userQuery,
                location: filters.company.location ?? location,
                industry: filters.company.industry,
                companySize: filters.company.companySize,
                headquarters: filters.company.headquarters,
            },
            targetCount,
        );
    }

    if (kind === 'posts' && filters?.posts) {
        return planPostsQueries(
            {
                keywords: filters.posts.keywords ?? userQuery,
                location: filters.posts.location ?? location,
                author: filters.posts.author,
                company: filters.posts.company,
                topic: filters.posts.topic,
            },
            targetCount,
        );
    }

    const q = userQuery.trim();
    const loc = (location ?? '').trim();
    const site =
        kind === 'in'
            ? 'site:linkedin.com/in'
            : kind === 'company'
              ? 'site:linkedin.com/company'
              : 'site:linkedin.com/posts';
    const out: DiscoveryQuery[] = [];

    const push = (text: string, source: string, priority: number) => {
        const t = text.replace(/\s+/g, ' ').trim();
        if (t && !out.some((x) => x.text === t)) out.push({ text: t, source, priority });
    };

    push(`${site} ${q}${loc ? ` ${loc}` : ''}`, 'site', 1);
    push(`${site} "${q}"${loc ? ` "${loc}"` : ''}`, 'site-quoted', 2);
    const path = kind === 'in' ? 'in' : kind === 'company' ? 'company' : 'posts';
    push(`${q}${loc ? ` ${loc}` : ''} linkedin.com/${path}`, 'natural', 3);

    if (loc) push(`${site} ${q} "${loc}"`, 'site-loc', 4);
    if (kind === 'company') push(`${q} company linkedin`, 'company-natural', 5);
    if (kind === 'posts') push(`site:linkedin.com/feed/update ${q}`, 'feed-update', 5);

    return out.sort((a, b) => a.priority - b.priority);
}

export function primaryQuery(userQuery: string, kind: LinkedInKind, location?: string): DiscoveryQuery {
    return planQueries(userQuery, kind, location)[0];
}
