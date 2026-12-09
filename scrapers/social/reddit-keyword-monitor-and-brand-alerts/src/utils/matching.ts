import type { MatchMode, MonitorMatchFields } from '../types.js';

export interface MatchConfig {
    keywords: string[];
    ignoreKeywords: string[];
    matchMode: MatchMode;
    caseSensitive: boolean;
}

const SNIPPET_RADIUS = 60;

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function singleKeywordMatches(text: string, keyword: string, mode: MatchMode, caseSensitive: boolean): boolean {
    if (!keyword || !text) return false;

    if (mode === 'regex') {
        try {
            const flags = caseSensitive ? '' : 'i';
            return new RegExp(keyword, flags).test(text);
        } catch {
            return false;
        }
    }

    if (mode === 'word') {
        const flags = caseSensitive ? '' : 'i';
        return new RegExp(`\\b${escapeRegex(keyword)}\\b`, flags).test(text);
    }

    const haystack = caseSensitive ? text : text.toLowerCase();
    const needle = caseSensitive ? keyword : keyword.toLowerCase();
    return haystack.includes(needle);
}

function findMatchIndex(text: string, keyword: string, mode: MatchMode, caseSensitive: boolean): number {
    if (mode === 'regex') {
        try {
            const flags = caseSensitive ? '' : 'i';
            const match = text.match(new RegExp(keyword, flags));
            return match?.index ?? -1;
        } catch {
            return -1;
        }
    }

    if (mode === 'word') {
        const flags = caseSensitive ? '' : 'i';
        const match = text.match(new RegExp(`\\b${escapeRegex(keyword)}\\b`, flags));
        return match?.index ?? -1;
    }

    const haystack = caseSensitive ? text : text.toLowerCase();
    const needle = caseSensitive ? keyword : keyword.toLowerCase();
    return haystack.indexOf(needle);
}

function buildSnippet(text: string, keyword: string, mode: MatchMode, caseSensitive: boolean): string {
    const index = findMatchIndex(text, keyword, mode, caseSensitive);
    if (index < 0) return text.slice(0, SNIPPET_RADIUS * 2).trim();

    const start = Math.max(0, index - SNIPPET_RADIUS);
    const end = Math.min(text.length, index + keyword.length + SNIPPET_RADIUS);
    const prefix = start > 0 ? '…' : '';
    const suffix = end < text.length ? '…' : '';
    return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

export function hasIgnoreKeyword(text: string, ignoreKeywords: string[], caseSensitive: boolean): boolean {
    if (!ignoreKeywords.length) return false;
    return ignoreKeywords.some((keyword) => singleKeywordMatches(text, keyword, 'substring', caseSensitive));
}

export function matchText(text: string, config: MatchConfig): MonitorMatchFields | null {
    if (!text || !config.keywords.length) return null;
    if (hasIgnoreKeyword(text, config.ignoreKeywords, config.caseSensitive)) return null;

    const matchedKeywords: string[] = [];
    let firstKeyword: string | null = null;

    for (const keyword of config.keywords) {
        if (singleKeywordMatches(text, keyword, config.matchMode, config.caseSensitive)) {
            matchedKeywords.push(keyword);
            if (!firstKeyword) firstKeyword = keyword;
        }
    }

    if (!matchedKeywords.length || !firstKeyword) return null;

    return {
        matchedKeywords,
        matchedSnippet: buildSnippet(text, firstKeyword, config.matchMode, config.caseSensitive),
        matchedIn: 'body',
    };
}

export function matchPost(
    title: string,
    body: string,
    config: MatchConfig,
    titleOnly: boolean,
): MonitorMatchFields | null {
    const titleText = title ?? '';
    const bodyText = body ?? '';
    const combined = `${titleText} ${bodyText}`.trim();

    if (hasIgnoreKeyword(combined, config.ignoreKeywords, config.caseSensitive)) return null;

    const titleMatch = matchText(titleText, config);
    if (titleMatch) {
        return { ...titleMatch, matchedIn: 'title' };
    }

    if (titleOnly) return null;

    const bodyMatch = matchText(bodyText, config);
    if (bodyMatch) {
        return { ...bodyMatch, matchedIn: 'body' };
    }

    return null;
}

export function matchComment(body: string, config: MatchConfig): MonitorMatchFields | null {
    const result = matchText(body ?? '', config);
    if (!result) return null;
    return { ...result, matchedIn: 'comment' };
}
