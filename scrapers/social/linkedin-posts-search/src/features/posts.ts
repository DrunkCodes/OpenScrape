import type { NormalizedInput, RunContext } from '../types.js';
import type { LinkedInClient } from '../utils/linkedinClient.js';
import type { SerpClient } from '../utils/serp.js';
import { LinkedInApiError } from '../utils/linkedinClient.js';
import { parseProfileHandle } from '../utils/fields.js';
import { LogMessages } from '../utils/actorLog.js';
import { harvestActivityIds, parsePublicPost } from '../parsers/post.js';
import { runPostSearch } from './search.js';

const ACTIVITY_URL = 'https://www.linkedin.com/feed/update/urn:li:activity:';

function activityUrl(id: string): string {
    return `${ACTIVITY_URL}${id}/`;
}

function normalizePostUrl(url: string): string {
    const clean = url.split('?')[0];
    const m = /urn:li:activity:(\d+)/.exec(clean) || /activity[-:](\d{15,25})/.exec(clean);
    return m ? activityUrl(m[1]) : clean;
}

export async function runPosts(
    input: NormalizedInput,
    client: LinkedInClient,
    serp: SerpClient,
    ctx: RunContext,
): Promise<void> {
    if (input.postSearchMode === 'keyword') {
        await runPostSearch(input, client, serp, ctx);
        return;
    }

    let pushed = 0;

    if (input.postSearchMode === 'url') {
        for (const url of input.postUrls) {
            if (pushed >= input.maxItems) break;
            const permalink = normalizePostUrl(url);
            try {
                const html = await client.fetchPublicHtml(permalink);
                const record = parsePublicPost(html, permalink, {
                    includeRaw: input.includeRaw,
                    includeComments: input.includeComments,
                });
                if (record) {
                    await ctx.pushData(record);
                    pushed += 1;
                } else {
                    ctx.log.warning(LogMessages.postUnavailable(permalink));
                }
            } catch {
                ctx.log.warning(LogMessages.postUnavailable(permalink));
            }
        }
    }

    if (input.postSearchMode === 'profile') {
        const activityHandles = input.activityProfiles.map(parseProfileHandle).filter(Boolean) as string[];
        for (const handle of activityHandles) {
            if (pushed >= input.maxItems) break;
            ctx.log.info(LogMessages.postsLoading(handle));
            let ids: string[] = [];
            try {
                const profileHtml = await client.fetchPublicHtml(
                    `https://www.linkedin.com/in/${encodeURIComponent(handle)}`,
                );
                ids = harvestActivityIds(profileHtml).slice(0, input.postsPerProfile * 4);
            } catch {
                ctx.log.warning(LogMessages.profileFailed(handle));
                continue;
            }
            ctx.log.info(LogMessages.postsFeedCount(handle, ids.length));

            let perProfile = 0;
            for (const id of ids) {
                if (perProfile >= input.postsPerProfile || pushed >= input.maxItems) break;
                const permalink = activityUrl(id);
                try {
                    const html = await client.fetchPublicHtml(permalink);
                    const record = parsePublicPost(html, permalink, {
                        includeRaw: input.includeRaw,
                        includeComments: input.includeComments,
                        sourceProfile: handle,
                    });
                    if (record) {
                        await ctx.pushData(record);
                        pushed += 1;
                        perProfile += 1;
                    }
                } catch (error) {
                    if (!(error instanceof LinkedInApiError && error.statusCode === 404)) {
                        ctx.log.warning(LogMessages.postFailed(id));
                    }
                }
            }
            ctx.log.info(LogMessages.postsPushed(handle, perProfile));
        }
    }

    ctx.log.info(LogMessages.postsTotal(pushed));
}