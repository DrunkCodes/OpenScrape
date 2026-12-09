import type { NormalizedInput, RunContext } from '../types.js';
import { parseModeratorsPayload, parseRulesPayload, parseSubreddit } from '../parsers/subreddit.js';
import type { RedditClient } from '../utils/redditClient.js';

export async function runSubredditInfo(
    input: NormalizedInput,
    client: RedditClient,
    ctx: RunContext,
): Promise<void> {
    const subreddits = input.infoSubreddits ?? [];
    if (!subreddits.length) {
        ctx.log.warning('Subreddit Info enabled but no subreddits — skipping');
        return;
    }

    const includeRules = input.includeRules !== false;
    const includeModerators = input.includeModerators === true;
    let total = 0;

    for (const subreddit of subreddits) {
        ctx.log.info(`Subreddit Info: r/${subreddit}`);

        const aboutPayload = await client.getJson<{ data: Record<string, unknown> }>(`/r/${subreddit}/about`);
        let rules = undefined;
        let moderators = undefined;

        if (includeRules) {
            try {
                const rulesPayload = await client.getJson(`/r/${subreddit}/about/rules`);
                rules = parseRulesPayload(rulesPayload);
            } catch {
                ctx.log.warning(`Could not fetch rules for r/${subreddit}`);
            }
        }

        if (includeModerators) {
            try {
                const modsPayload = await client.getJson(`/r/${subreddit}/about/moderators`);
                moderators = parseModeratorsPayload(modsPayload);
            } catch {
                ctx.log.warning(`Could not fetch moderators for r/${subreddit}`);
            }
        }

        const record = parseSubreddit(aboutPayload.data, 'subreddit_info', {
            includeRaw: input.includeRaw,
            rules,
            moderators,
        });
        await ctx.pushData(record);
        total += 1;
    }

    ctx.log.info(`Subreddit Info total: ${total} record(s)`);
}
