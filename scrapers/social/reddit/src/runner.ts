import type { ActorInput, DatasetRecord, RunContext, RunSummary } from './types.js';
import { normalizeInput } from './normalizeInput.js';
import { runCommentMonitor } from './features/commentMonitor.js';
import { runPostComments } from './features/postComments.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { runSearch } from './features/search.js';
import { runSubredditInfo } from './features/subredditInfo.js';
import { runSubredditPosts } from './features/subredditPosts.js';
import { runTrending } from './features/trending.js';
import { runUserProfile } from './features/userProfile.js';
import type { RedditClient } from './utils/redditClient.js';
import { isRedditUrl } from './utils/fields.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';

export function getEnabledFeatures(input: ActorInput): string[] {
    const features: string[] = [];
    if (input.enableSubredditPosts !== false) features.push('subreddit_posts');
    if (input.enablePostComments) features.push('post_comments');
    if (input.enableSearch) features.push('search');
    if (input.enableUserProfile) features.push('user_profile');
    if (input.enableSubredditInfo) features.push('subreddit_info');
    if (input.enableTrending) features.push('trending');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    if (input.enableCommentMonitor) features.push('comment_monitor');
    return features;
}

export function validateInput(input: ActorInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox.');
    }

    if (input.enableSubredditPosts !== false && !(input.subreddits?.length ?? 0)) {
        throw new Error('Subreddit Posts is enabled but subreddits is empty.');
    }

    if (input.enablePostComments && !(input.postUrls?.length ?? 0)) {
        throw new Error('Post & Comments is enabled but postUrls is empty.');
    }

    if (input.enableSearch && !(input.searchQueries?.length ?? 0)) {
        throw new Error('Search is enabled but searchQueries is empty.');
    }

    if (input.enableUserProfile && !(input.usernames?.length ?? 0)) {
        throw new Error('User Profile is enabled but usernames is empty.');
    }

    if (input.enableSubredditInfo && !(input.infoSubreddits?.length ?? 0)) {
        throw new Error('Subreddit Info is enabled but infoSubreddits is empty.');
    }

    if (input.enableScrapeByUrl) {
        const urls = input.scrapeUrls ?? [];
        if (!urls.length) throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
        for (const url of urls) {
            if (!isRedditUrl(url)) throw new Error(`Invalid Reddit URL: ${url}`);
        }
    }

    if (input.enableCommentMonitor) {
        if (!(input.monitorSubreddits?.length ?? 0)) {
            throw new Error('Comment Monitor is enabled but monitorSubreddits is empty.');
        }
        if (!(input.monitorKeywords?.length ?? 0)) {
            throw new Error('Comment Monitor is enabled but monitorKeywords is empty.');
        }
    }
}

/** Outer push callback: return `false` when PPE budget is exhausted after a write. */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export async function runActor(
    rawInput: ActorInput,
    client: RedditClient,
    pushData: PushDataFn,
    log: RunContext['log'],
): Promise<RunSummary> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const enabled = getEnabledFeatures(input);
    log.info(`Enabled features: ${enabled.join(', ')}`);

    let spendingLimitReached = false;

    const ctx: RunContext = {
        pushData: async (record) => {
            if (spendingLimitReached) {
                throw new SpendingLimitReachedError();
            }
            const canContinue = await pushData(record);
            if (canContinue === false) {
                spendingLimitReached = true;
                log.info(
                    'User spending limit reached — stopping further collection to avoid unpaid work.',
                );
                throw new SpendingLimitReachedError();
            }
            return canContinue;
        },
        log,
    };

    const runFeature = async (fn: () => Promise<void>): Promise<void> => {
        if (spendingLimitReached) return;
        try {
            await fn();
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) {
                spendingLimitReached = true;
                return;
            }
            throw error;
        }
    };

    if (input.enableSubredditPosts) {
        await runFeature(() => runSubredditPosts(input, client, ctx));
    }
    if (input.enablePostComments) {
        await runFeature(() => runPostComments(input, client, ctx));
    }
    if (input.enableSearch) {
        await runFeature(() => runSearch(input, client, ctx));
    }
    if (input.enableUserProfile) {
        await runFeature(() => runUserProfile(input, client, ctx));
    }
    if (input.enableSubredditInfo) {
        await runFeature(() => runSubredditInfo(input, client, ctx));
    }
    if (input.enableTrending) {
        await runFeature(() => runTrending(input, client, ctx));
    }
    if (input.enableScrapeByUrl) {
        await runFeature(() => runScrapeByUrl(input, client, ctx));
    }
    if (input.enableCommentMonitor) {
        await runFeature(() => runCommentMonitor(input, client, ctx));
    }

    return { enabledFeatures: enabled, spendingLimitReached };
}
