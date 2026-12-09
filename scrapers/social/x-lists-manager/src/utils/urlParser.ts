/**
 * Extract list IDs from raw IDs or full x.com / twitter.com list URLs.
 *
 * Accepts, in the same field:
 *  - a bare numeric list id: 1234567890123456789
 *  - https://x.com/i/lists/1234567890123456789
 *  - https://twitter.com/i/lists/1234567890123456789
 *  - .../lists/<id> and ?list_id=<id> variants
 */

const LIST_PATTERNS = [
    /\/i\/lists\/(\d{6,25})\b/i,
    /\/lists\/(\d{6,25})\b/i,
    /[?&]list_id=(\d{6,25})\b/i,
];

const BARE_ID = /^\d{6,25}$/;

export function isXUrl(url: string): boolean {
    return /(?:^https?:\/\/)?(?:www\.)?(?:twitter\.com|x\.com)\//i.test(url.trim());
}

/** Return the list id from a single token (bare id or URL), or null. */
export function extractListId(token: string): string | null {
    const t = token.trim();
    if (!t) return null;
    if (BARE_ID.test(t)) return t;
    for (const pat of LIST_PATTERNS) {
        const m = t.match(pat);
        if (m) return m[1];
    }
    return null;
}

/** Map a mixed list of ids/URLs to clean numeric list ids (order preserved). */
export function extractListIds(tokens: string[]): string[] {
    const out: string[] = [];
    for (const token of tokens) {
        const id = extractListId(token);
        if (id) out.push(id);
    }
    return out;
}

export function listSourceUrl(listId: string | null | undefined): string | null {
    if (!listId) return null;
    return `https://x.com/i/lists/${listId}`;
}
