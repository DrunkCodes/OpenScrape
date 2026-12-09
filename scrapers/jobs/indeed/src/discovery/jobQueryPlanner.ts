import { norm } from './queryCommon.js';

const JOB_SYNONYMS: Record<string, string[]> = {
    'software engineer': ['software developer', 'backend engineer', 'full stack developer'],
    'data scientist': ['machine learning engineer', 'ML engineer', 'data analyst'],
    'product manager': ['product owner', 'product lead'],
    'devops': ['site reliability engineer', 'SRE', 'platform engineer'],
    'warehouse': ['warehouse associate', 'distribution center', 'fulfillment'],
    'nurse': ['registered nurse', 'RN', 'nursing'],
};

/** Broaden keyword coverage for large result targets. */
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
    if (company) push(company);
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

/** Max result window for a single keyword search. */
export function maxJobPaginationOffset(targetCount: number, pageSize = 15): number {
    return Math.min(Math.max(targetCount * 2, pageSize * 4), 1000);
}