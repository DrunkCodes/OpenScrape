import type { ActorInput, RunContext } from '../types.js';
import type { TikTokClient } from '../utils/tiktokClient.js';
import { USER_DETAIL_PATH } from '../utils/constants.js';
import {
    extractUniversalData,
    findUserStruct,
    parseUserDetail,
    type TikTokUser,
} from '../utils/parse.js';
import { mapUser } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import {
    DETAIL_CONCURRENCY,
    KEYWORD_CONCURRENCY,
    mapWithConcurrency,
} from '../utils/concurrency.js';
import type { TikTokRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { normalizeUsername } from '../utils/urlParse.js';
import { searchUsersByKeyword, usernamesFromUrls } from '../utils/userSearch.js';
import { resolveTagsForKeyword } from '../utils/keywordTags.js';
import { fetchUserVideos } from './userVideos.js';

async function fetchFullProfile(
    client: TikTokClient,
    username: string,
): Promise<TikTokUser | null> {
    let user: TikTokUser | null = null;
    let source = 'user_detail';

    try {
        const params = client.baseParams({ uniqueId: username });
        const payload = await client.getJson(USER_DETAIL_PATH, {
            params,
            referer: `https://www.tiktok.com/@${username}`,
            sign: true,
        });
        user = parseUserDetail(payload);
        if (user) source = 'user_detail_http';
    } catch {
        /* HTML */
    }

    if (!user) {
        try {
            const html = await client.getHtml(
                `https://www.tiktok.com/@${username}`,
                `https://www.tiktok.com/@${username}`,
            );
            const scope = extractUniversalData(html);
            if (scope) {
                const detail = (scope as Record<string, unknown>)['webapp.user-detail'];
                if (detail && typeof detail === 'object') {
                    user = parseUserDetail(detail as Record<string, unknown>);
                    if (!user) {
                        user = parseUserDetail({
                            userInfo: detail as Record<string, unknown>,
                        });
                    }
                }
                if (!user) {
                    const u = findUserStruct(scope);
                    if (u) {
                        user = parseUserDetail(
                            u.user
                                ? (u as Record<string, unknown>)
                                : {
                                      userInfo: {
                                          user: u,
                                          stats: (u as Record<string, unknown>).stats,
                                      },
                                  },
                        );
                        if (!user) user = parseUserDetail({ userInfo: u });
                    }
                }
                if (user) source = 'page_rehydration';
            }
        } catch {
            /* soft */
        }
    }

    if (user) user.source = source;
    return user;
}

/**
 * Creators / Accounts — LinkedIn People–style depth.
 *
 * Modes:
 *   url     → accountUsernames + accountUrls
 *   keyword → Chromium user search / HTTP preview / authors from tag videos
 *             then full profile hydrate
 */
export async function runUserProfile(
    input: ActorInput,
    client: TikTokClient,
    ctx: RunContext,
    state: TikTokRunState,
    maxItems: number,
): Promise<void> {
    const region = (input.region ?? 'US').toUpperCase();
    const mode = input.accountMode ?? 'url';
    let saved = 0;
    const tokenSession = ctx.tokenSession;

    /** username(lower) → { display, discoveryQuery } */
    const targets = new Map<string, { display: string; discoveryQuery: string | null }>();

    const addTarget = (username: string, discoveryQuery: string | null) => {
        const n = normalizeUsername(username);
        if (!n) return;
        const key = n.toLowerCase();
        if (!targets.has(key)) {
            targets.set(key, { display: n, discoveryQuery });
        }
    };

    // Direct usernames / URLs
    for (const u of input.accountUsernames ?? []) addTarget(u, null);
    for (const u of input.usernames ?? []) addTarget(u, null);
    for (const n of usernamesFromUrls(input.accountUrls ?? [])) addTarget(n, null);

    // Keyword discovery (keywords in parallel; session work serialized)
    if (mode === 'keyword' || (input.accountKeywords?.length && !targets.size)) {
        const keywords = (input.accountKeywords ?? []).map((k) => k.trim()).filter(Boolean);
        const perKw = Math.min(Math.max(input.accountsPerKeyword ?? 15, 1), 50);

        if (keywords.length) {
            ctx.log.info(
                `Creator discovery: ${keywords.length} keyword(s), up to ${KEYWORD_CONCURRENCY} in parallel`,
            );
        }

        await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (kw) => {
            if (!(await state.canContinue(maxItems))) return;
            ctx.log.info(LogMessages.userProfileSearch(kw, perKw));
            let found = 0;

            if (tokenSession) {
                try {
                    const names = await tokenSession.searchUsers(kw, perKw);
                    for (const n of names) {
                        addTarget(n, kw);
                        found += 1;
                    }
                } catch (err) {
                    ctx.log.warning(`Creator search "${kw}": ${safeErrorMessage(err)}`);
                }
            }

            if (found < perKw) {
                try {
                    const hits = await searchUsersByKeyword(client, kw, {
                        limit: perKw - found,
                    });
                    for (const hit of hits) {
                        addTarget(hit.uniqueId, kw);
                        found += 1;
                    }
                } catch {
                    /* soft-fail */
                }
            }

            if (found < 3 && tokenSession) {
                try {
                    const tags = await resolveTagsForKeyword(client, kw, {
                        maxTags: 2,
                        useSuggestions: true,
                    });
                    const { videos } = await tokenSession.searchVideos(kw, Math.min(perKw * 2, 24), {
                        preferredTags: tags.tags,
                    });
                    for (const v of videos) {
                        if (v.author) {
                            addTarget(v.author, kw);
                            found += 1;
                        }
                    }
                } catch {
                    /* soft-fail */
                }
            }

            ctx.log.info(LogMessages.userProfileSearchHits(found, kw));
        });

        // Cap total by accountsPerKeyword * keywords roughly
        if (targets.size > perKw * Math.max(keywords.length, 1)) {
            const keep = perKw * Math.max(keywords.length, 1);
            const keys = [...targets.keys()].slice(0, keep);
            const next = new Map<string, { display: string; discoveryQuery: string | null }>();
            for (const k of keys) next.set(k, targets.get(k)!);
            targets.clear();
            for (const [k, v] of next) targets.set(k, v);
        }
    }

    if (!targets.size) {
        ctx.log.warning(LogMessages.userProfileSkip);
        return;
    }

    const entries = [...targets.entries()];
    ctx.log.info(LogMessages.userProfileHydrate(entries.length));

    await mapWithConcurrency(entries, DETAIL_CONCURRENCY, async ([, meta]) => {
        if (!(await state.canContinue(maxItems))) return;
        const username = meta.display;
        ctx.log.info(LogMessages.userProfileStart(username));
        try {
            const user = await fetchFullProfile(client, username);
            if (!user) {
                ctx.log.warning(LogMessages.userProfileMissing(username));
                return;
            }

            const record = mapUser(user, region, {
                discoveryQuery: meta.discoveryQuery,
            });
            if (input.includeRaw) {
                record.rawData = user as unknown as Record<string, unknown>;
            }

            // Embed recent videos in the single creator row (no separate video rows).
            if (input.accountFetchRecentVideos) {
                const recent = await fetchUserVideos(
                    input,
                    client,
                    username,
                    ctx.tokenSession,
                    ctx.log,
                );
                if (recent.length) record.recentVideos = recent;
            }

            const ok = await ctx.pushData(record, `up:${user.uniqueId.toLowerCase()}`);
            if (ok) saved += 1;
        } catch (err) {
            ctx.log.warning(`Creator @${username}: ${safeErrorMessage(err)}`);
        }
    });

    ctx.log.info(LogMessages.userProfileDone(saved));
}
