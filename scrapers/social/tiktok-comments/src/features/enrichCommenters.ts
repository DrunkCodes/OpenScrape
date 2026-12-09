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
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { TikTokRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { normalizeUsername } from '../utils/urlParse.js';

/** Pure-HTTP profile fetch (user_detail API, then page rehydration). Browserless + fast. */
async function fetchFullProfile(
    client: TikTokClient,
    username: string,
): Promise<TikTokUser | null> {
    let user: TikTokUser | null = null;

    try {
        const params = client.baseParams({ uniqueId: username });
        const payload = await client.getJson(USER_DETAIL_PATH, {
            params,
            referer: `https://www.tiktok.com/@${username}`,
            sign: true,
        });
        user = parseUserDetail(payload);
    } catch {
        /* HTML fallback below */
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
                if (user) user.source = 'page_rehydration';
            }
        } catch {
            /* soft */
        }
    }

    return user;
}

/**
 * Optional step: turn each unique commenter into a full creator profile row.
 * Runs after comments are scraped; uses the usernames collected during the run.
 */
export async function runEnrichCommenters(
    input: ActorInput,
    client: TikTokClient,
    ctx: RunContext,
    state: TikTokRunState,
    maxItems: number,
): Promise<void> {
    const region = (input.region ?? 'US').toUpperCase();
    const cap = Math.min(Math.max(input.enrichMaxProfiles ?? 200, 1), 2000);
    const usernames = (await state.getCommenters(cap)).map((u) => normalizeUsername(u)).filter(Boolean);

    if (!usernames.length) {
        ctx.log.info(LogMessages.enrichSkip);
        return;
    }

    ctx.log.info(LogMessages.enrichStart(usernames.length));
    let saved = 0;

    await mapWithConcurrency(usernames, DETAIL_CONCURRENCY, async (username) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const user = await fetchFullProfile(client, username);
            if (!user) {
                ctx.log.warning(LogMessages.enrichMissing(username));
                return;
            }
            const record = mapUser(user, region, { discoveryQuery: 'commenter_enrichment' });
            if (input.includeRaw) {
                record.rawData = user as unknown as Record<string, unknown>;
            }
            const ok = await ctx.pushData(record, `enr:${user.uniqueId.toLowerCase()}`);
            if (ok) saved += 1;
        } catch (err) {
            ctx.log.warning(`Commenter @${username}: ${safeErrorMessage(err)}`);
        }
    });

    ctx.log.info(LogMessages.enrichDone(saved));
}
