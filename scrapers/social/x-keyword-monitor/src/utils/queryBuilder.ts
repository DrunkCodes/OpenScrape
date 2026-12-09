/**
 * X search query assembly for the keyword monitor.
 *
 * Two token families are supported:
 *  - Plain keywords  -> quoted phrases: "brand name"
 *  - Hashtags/cashtags/mentions -> bare tokens: #ai, $tsla, @openai
 *
 * Tokens are grouped into compound OR queries under X's query-length budget,
 * with optional suffix operators (lang:, min_faves:, -is:retweet) appended.
 * Operators are best-effort on X search, so every filter is ALSO re-validated
 * in code post-fetch (see features/shared.ts).
 */

const PLAIN_FORBIDDEN = /[()"@#$\\]/g;
const HANDLE_ALLOWED = /[^a-zA-Z0-9_]/g;

/** Clean a plain keyword; returns null when unusable. */
export function sanitizeKeyword(term: string): string | null {
    let cleaned = term.replace(PLAIN_FORBIDDEN, ' ').trim();
    cleaned = cleaned.replace(/\s+/g, ' ');
    if (cleaned.length < 2 || cleaned.length > 60) return null;
    if (cleaned.startsWith('-')) {
        cleaned = cleaned.replace(/^-+/, '').trim();
    }
    return cleaned || null;
}

/** Normalize a hashtag/cashtag token like "#AI" or "$tsla"; null when unusable. */
function sanitizeTag(term: string): string | null {
    const sigil = term.trim()[0];
    const body = term
        .trim()
        .slice(1)
        .replace(/[^a-zA-Z0-9_]/g, '')
        .trim();
    if (!body) return null;
    return `${sigil}${body}`;
}

/** Normalize an @handle into `@handle`; null when unusable. */
export function sanitizeMention(handle: string): string | null {
    const body = handle.trim().replace(/^@+/, '').replace(HANDLE_ALLOWED, '').trim();
    if (!body) return null;
    return `@${body}`;
}

/**
 * Convert a raw keyword into a query token. Terms starting with `#` or `$`
 * are treated as hashtags/cashtags (bare); everything else is a quoted phrase.
 */
function keywordToToken(raw: string): string | null {
    const term = raw.trim();
    if (!term) return null;
    if (term.startsWith('#') || term.startsWith('$')) {
        return sanitizeTag(term);
    }
    const cleaned = sanitizeKeyword(term);
    return cleaned ? `"${cleaned}"` : null;
}

export interface MonitorQueryOptions {
    keywords: string[];
    mentions: string[];
    language?: string;
    minLikes?: number;
    excludeRetweets?: boolean;
    maxQueryLength?: number;
}

/** Build the operator suffix shared by every generated query. */
function buildSuffix(options: MonitorQueryOptions): string {
    const parts: string[] = [];
    if (options.language?.trim()) parts.push(`lang:${options.language.trim()}`);
    if (options.minLikes && options.minLikes > 0) parts.push(`min_faves:${options.minLikes}`);
    if (options.excludeRetweets) parts.push('-is:retweet');
    return parts.length ? ` ${parts.join(' ')}` : '';
}

/** Group tokens into `(a OR b ...)` queries under the length budget. */
function groupTokens(tokens: string[], suffix: string, maxQueryLength: number): string[] {
    const available = maxQueryLength - suffix.length;
    const queries: string[] = [];
    let current: string[] = [];
    let currentLen = 0;

    for (const token of tokens) {
        const added = token.length + (current.length ? 4 : 0); // 4 = " OR "
        if (currentLen + added > available && current.length) {
            queries.push(`(${current.join(' OR ')})${suffix}`);
            current = [token];
            currentLen = token.length;
        } else {
            current.push(token);
            currentLen += added;
        }
    }
    if (current.length) {
        queries.push(`(${current.join(' OR ')})${suffix}`);
    }
    return queries;
}

/**
 * Build compound OR queries from plain keywords, hashtags/cashtags, and mentions.
 * A single unique token produces a bare query without parentheses.
 */
export function buildMonitorQueries(options: MonitorQueryOptions): string[] {
    const maxQueryLength = options.maxQueryLength ?? 480;
    const suffix = buildSuffix(options);

    const tokens: string[] = [];
    for (const kw of options.keywords) {
        const token = keywordToToken(kw);
        if (token) tokens.push(token);
    }
    for (const mention of options.mentions) {
        const token = sanitizeMention(mention);
        if (token) tokens.push(token);
    }

    const unique = [...new Set(tokens)];
    if (!unique.length) return [];
    return groupTokens(unique, suffix, maxQueryLength);
}

/**
 * Assemble the final set of monitor queries: explicit raw queries pass through
 * verbatim (operators fully supported); keywords + mentions are auto-assembled.
 */
export function resolveMonitorQueries(
    rawQueries: string[],
    keywords: string[],
    mentions: string[],
    options: Omit<MonitorQueryOptions, 'keywords' | 'mentions'>,
): string[] {
    const explicit = rawQueries.map((q) => q.trim()).filter(Boolean);
    const built = buildMonitorQueries({ ...options, keywords, mentions });
    return [...new Set([...explicit, ...built])];
}
