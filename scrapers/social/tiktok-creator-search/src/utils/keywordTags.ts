/**
 * Multi-word keyword → best TikTok hashtag candidates.
 *
 * Uses:
 *  1. Lexical variants (gym tips → gymtips, gym_tips, gym)
 *  2. Live search suggestions (unsigned HTTP) for hashtag-like phrases
 */

import type { TikTokClient } from './tiktokClient.js';
import { SEARCH_PREVIEW_PATH } from './constants.js';
import { parseSuggestions } from './parse.js';
import { keywordToTagCandidates } from './chromiumSigned.js';

export interface TagResolution {
    keyword: string;
    tags: string[];
    fromSuggestions: string[];
    fromLexical: string[];
}

function slugTag(text: string): string {
    return text
        .trim()
        .replace(/^#/, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '');
}

function isHashtagLike(content: string): boolean {
    const t = content.trim();
    if (t.startsWith('#')) return true;
    // single token alphanumeric / underscore
    return /^[\p{L}\p{N}_]{2,40}$/u.test(t.replace(/^#/, ''));
}

/**
 * Expand keyword via TikTok search preview suggestions; pick hashtag-like terms.
 */
export async function resolveTagsForKeyword(
    client: TikTokClient,
    keyword: string,
    options: { maxTags?: number; useSuggestions?: boolean } = {},
): Promise<TagResolution> {
    const maxTags = options.maxTags ?? 5;
    const useSuggestions = options.useSuggestions !== false;
    const lexical = keywordToTagCandidates(keyword);
    const fromSuggestions: string[] = [];

    if (useSuggestions) {
        try {
            const payload = await client.getJson(SEARCH_PREVIEW_PATH, {
                params: { keyword, count: 20 },
                referer: `https://www.tiktok.com/search?q=${encodeURIComponent(keyword)}`,
            });
            const suggestions = parseSuggestions(payload, { query: keyword, limit: 20 });
            for (const s of suggestions) {
                if (!isHashtagLike(s.content) && !s.content.includes('#')) {
                    // multi-word suggestion → also try compacted form
                    const compact = slugTag(s.content);
                    if (compact.length >= 3 && compact.length <= 40) {
                        if (!fromSuggestions.includes(compact)) fromSuggestions.push(compact);
                    }
                    continue;
                }
                const tag = slugTag(s.content);
                if (tag.length >= 2 && tag.length <= 40 && !fromSuggestions.includes(tag)) {
                    fromSuggestions.push(tag);
                }
            }
        } catch {
            // soft-fail — lexical only
        }
    }

    // Rank: exact lexical compact first, then suggestion hashtags, then other lexical
    const ranked: string[] = [];
    const push = (t: string) => {
        if (t && !ranked.includes(t)) ranked.push(t);
    };

    const primary = slugTag(keyword);
    if (primary) push(primary);

    for (const t of fromSuggestions) push(t);
    for (const t of lexical) push(t);

    // Prefer tags that share tokens with the original keyword
    const tokens = keyword
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((t) => t.length > 2);
    ranked.sort((a, b) => {
        const score = (tag: string) => {
            let s = 0;
            if (tag === primary) s += 10;
            for (const tok of tokens) {
                if (tag.includes(tok)) s += 3;
            }
            if (fromSuggestions.includes(tag)) s += 2;
            // Prefer medium length tags
            if (tag.length >= 4 && tag.length <= 20) s += 1;
            return s;
        };
        return score(b) - score(a);
    });

    return {
        keyword,
        tags: ranked.slice(0, maxTags),
        fromSuggestions: fromSuggestions.slice(0, maxTags),
        fromLexical: lexical,
    };
}

/** Resolve tags for many keywords (sequential — light unsigned HTTP). */
export async function resolveTagsForKeywords(
    client: TikTokClient,
    keywords: string[],
    options?: { maxTags?: number; useSuggestions?: boolean },
): Promise<Map<string, TagResolution>> {
    const map = new Map<string, TagResolution>();
    for (const kw of keywords) {
        map.set(kw, await resolveTagsForKeyword(client, kw, options));
    }
    return map;
}
