import type { PeopleSearchFilters } from './peopleSearch.js';
import { planPeopleQueries } from './peopleSearch.js';

export interface DiscoveryQuery {
    text: string;
    source: string;
    priority: number;
}

export interface EntitySearchFilters {
    people?: Partial<PeopleSearchFilters>;
}

/**
 * Build people search query variants — ordered by expected hit rate (best first).
 */
export function planQueries(
    userQuery: string,
    location?: string,
    filters?: EntitySearchFilters,
    targetCount = 25,
): DiscoveryQuery[] {
    if (filters?.people) {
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

    const q = userQuery.trim();
    const loc = (location ?? '').trim();
    const site = 'site:linkedin.com/in';
    const out: DiscoveryQuery[] = [];

    const push = (text: string, source: string, priority: number) => {
        const t = text.replace(/\s+/g, ' ').trim();
        if (t && !out.some((x) => x.text === t)) out.push({ text: t, source, priority });
    };

    push(`${site} ${q}${loc ? ` ${loc}` : ''}`, 'site', 1);
    push(`${site} "${q}"${loc ? ` "${loc}"` : ''}`, 'site-quoted', 2);
    push(`${q}${loc ? ` ${loc}` : ''} linkedin.com/in`, 'natural', 3);
    if (loc) push(`${site} ${q} "${loc}"`, 'site-loc', 4);

    return out.sort((a, b) => a.priority - b.priority);
}

export function primaryQuery(userQuery: string, location?: string): DiscoveryQuery {
    return planQueries(userQuery, location)[0];
}