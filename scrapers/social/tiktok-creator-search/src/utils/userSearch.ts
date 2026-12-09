/**
 * Creator discovery by keyword — /api/search/user/preview/ (unsigned, reliable).
 */

import type { TikTokClient } from './tiktokClient.js';
import { SEARCH_USER_PREVIEW_PATH, TIKTOK_WEB_BASE } from './constants.js';
import { parseUserSearchPreview, type TikTokUser } from './parse.js';

export async function searchUsersByKeyword(
    client: TikTokClient,
    keyword: string,
    options: { limit?: number } = {},
): Promise<TikTokUser[]> {
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
    const q = keyword.trim();
    if (!q) return [];

    const payload = await client.getJson(SEARCH_USER_PREVIEW_PATH, {
        params: {
            keyword: q,
            count: limit,
            // common web params help some regions
            ...client.baseParams({}),
        },
        referer: `${TIKTOK_WEB_BASE}/search/user?q=${encodeURIComponent(q)}`,
    });

    let users = parseUserSearchPreview(payload, { query: q, limit });

    // Fallback: general preview sometimes embeds user-like unique ids in content
    if (!users.length) {
        const general = await client.getJson('/api/search/general/preview/', {
            params: { keyword: q, count: limit },
            referer: `${TIKTOK_WEB_BASE}/search?q=${encodeURIComponent(q)}`,
        });
        users = parseUserSearchPreview(general, { query: q, limit });
    }

    return users;
}

/** Collect usernames from profile URLs like https://www.tiktok.com/@x */
export function usernamesFromUrls(urls: string[]): string[] {
    const out: string[] = [];
    for (const raw of urls) {
        const t = raw.trim();
        if (!t) continue;
        try {
            if (t.startsWith('@')) {
                const u = t.slice(1).split(/[/?#]/)[0];
                if (u) out.push(u);
                continue;
            }
            const url = t.includes('://') ? new URL(t) : new URL(`https://www.tiktok.com/${t.replace(/^\//, '')}`);
            const m = url.pathname.match(/^\/@([^/]+)/i);
            if (m?.[1]) out.push(m[1]);
        } catch {
            const bare = t.replace(/^@/, '').split(/[/?#]/)[0];
            if (bare && !bare.includes(' ')) out.push(bare);
        }
    }
    return out;
}
