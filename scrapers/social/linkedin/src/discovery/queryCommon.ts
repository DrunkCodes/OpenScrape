import type { DiscoveryQuery } from './queryPlanner.js';

export function norm(s?: string): string {
    return (s ?? '').replace(/\s+/g, ' ').trim();
}

export function quote(s: string): string {
    const t = norm(s);
    return t.includes(' ') ? `"${t}"` : t;
}

export function pushUnique(out: DiscoveryQuery[], text: string, source: string, priority: number): void {
    const t = norm(text);
    if (!t || out.some((x) => x.text === t)) return;
    out.push({ text: t, source, priority });
}

export const LOCATION_ALIASES: Record<string, string[]> = {
    'san francisco': ['San Francisco Bay Area', 'SF Bay Area', 'California'],
    'new york': ['New York City', 'NYC', 'Greater New York City Area'],
    'london': ['Greater London', 'London Area', 'United Kingdom'],
    'berlin': ['Berlin Metropolitan Area', 'Germany'],
    'remote': ['Remote', 'Work from home'],
    'united states': ['USA', 'US', 'America'],
};

export function expandLocationAliases(
    out: DiscoveryQuery[],
    sitePrefix: string,
    kw: string,
    loc: string,
    extra?: string,
    priorityStart = 30,
): void {
    const aliases = LOCATION_ALIASES[loc.toLowerCase()] ?? [];
    for (const [i, alias] of aliases.slice(0, 3).entries()) {
        const terms = [quote(kw), quote(alias), extra ? quote(extra) : ''].filter(Boolean).join(' ');
        pushUnique(out, `${sitePrefix} ${terms}`, `loc-alias-${alias.replace(/\s+/g, '-')}`, priorityStart + i);
    }
}

/** Alphabet-sliced queries for high-volume SERP discovery. */
export function expandAlphabetQueriesGeneric(
    sitePrefix: string,
    baseTerms: string[],
    targetCount: number,
    currentCount: number,
): DiscoveryQuery[] {
    const out: DiscoveryQuery[] = [];
    if (currentCount >= targetCount || targetCount < 40) return out;

    const base = baseTerms.filter(Boolean).map(quote).join(' ');
    if (!base) return out;

    const lettersNeeded = Math.min(26, Math.max(1, Math.ceil((targetCount - currentCount) / 12)));
    for (const letter of 'abcdefghijklmnopqrstuvwxyz'.slice(0, lettersNeeded)) {
        pushUnique(out, `${sitePrefix} ${base} ${letter}`, `alpha-${letter}`, 100);
    }
    return out.sort((a, b) => a.priority - b.priority);
}

export function pagesPerQuery(targetCount: number, queryCount: number): number {
    const perQueryTarget = Math.max(20, Math.ceil(targetCount / Math.max(queryCount, 1)));
    const pages = Math.ceil(perQueryTarget / 18);
    if (targetCount >= 500) return Math.min(pages, 25);
    if (targetCount >= 100) return Math.min(pages, 12);
    if (targetCount >= 30) return Math.min(pages, 5);
    return Math.min(pages, 2);
}

export function maxQueryVariantsForTarget(targetCount: number): number {
    if (targetCount >= 500) return 40;
    if (targetCount >= 200) return 25;
    if (targetCount >= 50) return 12;
    return 6;
}
