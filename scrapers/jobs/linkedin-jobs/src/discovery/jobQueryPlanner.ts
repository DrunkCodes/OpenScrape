import { norm } from './queryCommon.js';

const JOB_SYNONYMS: Record<string, string[]> = {
    'software engineer': ['software developer', 'SWE', 'backend engineer', 'full stack developer'],
    'data scientist': ['machine learning engineer', 'ML engineer', 'data analyst'],
    'product manager': ['product owner', 'PM', 'product lead'],
    'devops': ['site reliability engineer', 'SRE', 'platform engineer'],
    'frontend': ['front end developer', 'react developer', 'UI engineer'],
    'backend': ['back end developer', 'server engineer', 'API engineer'],
};

/**
 * Expand job keywords for high-volume LinkedIn jobs guest search.
 * Mirrors how users refine searches on LinkedIn Jobs.
 */
export function expandJobKeywords(
    keywords: string,
    options: { title?: string; company?: string; location?: string },
    targetCount: number,
): string[] {
    const out: string[] = [];
    const kw = norm(keywords);
    const title = norm(options.title);
    const company = norm(options.company);
    const loc = norm(options.location);

    const push = (q: string) => {
        const t = norm(q);
        if (t && !out.includes(t)) out.push(t);
    };

    if (title && company) push(`${title} ${company}`);
    if (title && kw && title.toLowerCase() !== kw.toLowerCase()) push(`${title} ${kw}`);
    if (title) push(title);
    if (company && kw) push(`${kw} ${company}`);
    if (kw) push(kw);
    if (title && loc) push(`${title} ${loc}`);
    if (kw && loc && !out.some((q) => q.includes(loc))) push(`${kw} ${loc}`);

    if (targetCount > 50) {
        const base = title || kw;
        const syns = JOB_SYNONYMS[base.toLowerCase()] ?? [];
        for (const syn of syns.slice(0, 4)) push(syn);
    }

    if (!out.length) push('');
    return out;
}

/** Max pagination offset for LinkedIn jobs guest API (10 results per page). */
export function maxJobPaginationOffset(targetCount: number): number {
    return Math.min(Math.max(targetCount * 2, 100), 1000);
}
