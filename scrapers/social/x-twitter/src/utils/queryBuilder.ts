/**
 * X search query assembly (ported from LeadzKit query_builder.py).
 */

const X_QUERY_FORBIDDEN = /[()"@#\\]/g;

export function sanitizeKeyword(term: string): string | null {
    let cleaned = term.replace(X_QUERY_FORBIDDEN, ' ').trim();
    cleaned = cleaned.replace(/\s+/g, ' ');
    if (cleaned.length < 2 || cleaned.length > 60) return null;
    if (cleaned.startsWith('-')) {
        cleaned = cleaned.replace(/^-+/, '').trim();
    }
    return cleaned || null;
}

export interface QueryBuilderOptions {
    keywords: string[];
    negativeKeywords?: string[];
    language?: string;
    minLikes?: number;
    excludeRetweets?: boolean;
    maxQueryLength?: number;
}

/**
 * Group keywords into compound OR queries under X's query length budget.
 */
export function buildSearchQueries(options: QueryBuilderOptions): string[] {
    const {
        keywords,
        negativeKeywords = [],
        language,
        minLikes = 0,
        excludeRetweets = false,
        maxQueryLength = 480,
    } = options;

    const suffixParts: string[] = [];
    if (language?.trim()) suffixParts.push(`lang:${language.trim()}`);
    if (minLikes > 0) suffixParts.push(`min_faves:${minLikes}`);
    if (excludeRetweets) suffixParts.push('-is:retweet');
    for (const nk of negativeKeywords) {
        const cleaned = sanitizeKeyword(nk);
        if (cleaned) suffixParts.push(`-"${cleaned}"`);
    }

    const suffix = suffixParts.length ? ` ${suffixParts.join(' ')}` : '';
    const available = maxQueryLength - suffix.length;

    const queries: string[] = [];
    let current: string[] = [];
    let currentLen = 0;

    for (const raw of keywords) {
        const cleaned = sanitizeKeyword(raw);
        if (!cleaned) continue;
        const term = `"${cleaned}"`;
        const added = term.length + (current.length ? 4 : 0);

        if (currentLen + added > available && current.length) {
            queries.push(`(${current.join(' OR ')})${suffix}`);
            current = [term];
            currentLen = term.length;
        } else {
            current.push(term);
            currentLen += added;
        }
    }

    if (current.length) {
        queries.push(`(${current.join(' OR ')})${suffix}`);
    }

    return queries;
}

/** Merge explicit queries and auto-built queries from plain terms. */
export function resolveSearchQueries(
    searchQueries: string[],
    searchTerms: string[],
    options: Omit<QueryBuilderOptions, 'keywords'>,
): string[] {
    const explicit = searchQueries.map((q) => q.trim()).filter(Boolean);
    const built =
        searchTerms.length > 0
            ? buildSearchQueries({ ...options, keywords: searchTerms })
            : [];
    return [...new Set([...explicit, ...built])];
}
