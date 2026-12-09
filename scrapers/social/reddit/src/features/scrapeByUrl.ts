import type { NormalizedInput, RunContext, ScrapeByUrlRecord } from '../types.js';
import { runPostComments } from './postComments.js';
import { runSearch } from './search.js';
import { runSubredditPosts } from './subredditPosts.js';
import { runUserProfile } from './userProfile.js';
import {
    isRedditUrl,
    parsePostId,
    parseSubredditFromUrl,
    parseUsernameFromUrl,
    stripSubredditPrefix,
    stripUsernamePrefix,
} from '../utils/fields.js';
import type { RedditClient } from '../utils/redditClient.js';

type DetectedType = 'post' | 'comment' | 'subreddit' | 'user' | 'search' | 'listing' | 'unknown';

function detectUrlType(url: string): DetectedType {
    const lower = url.toLowerCase();
    if (/\/comments\//.test(lower)) return 'post';
    if (/\/search\/?/.test(lower)) return 'search';
    if (/\/r\/[^/]+\/comments\//.test(lower)) return 'post';
    if (/\/r\/[^/?#]+\/?(?:$|\?|#)/.test(lower) && !/\/comments\//.test(lower)) return 'subreddit';
    if (/\/(?:u|user)\/[^/?#]+/.test(lower)) return 'user';
    if (/redd\.it\//.test(lower)) return 'post';
    return 'unknown';
}

function extractSearchQuery(url: string): string | null {
    try {
        const parsed = new URL(url);
        return parsed.searchParams.get('q');
    } catch {
        return null;
    }
}

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: RedditClient,
    ctx: RunContext,
): Promise<void> {
    const urls = input.scrapeUrls ?? [];
    if (!urls.length) {
        ctx.log.warning('Scrape By URL enabled but no URLs — skipping');
        return;
    }

    let total = 0;

    for (const sourceUrl of urls) {
        if (!isRedditUrl(sourceUrl)) {
            ctx.log.warning(`Skipping non-Reddit URL: ${sourceUrl}`);
            continue;
        }

        const detectedType = detectUrlType(sourceUrl);
        ctx.log.info(`Scrape By URL: ${sourceUrl} (detected=${detectedType})`);
        let urlCount = 0;

        const pushWrapper = async (record: Parameters<RunContext['pushData']>[0]) => {
            const wrapped: ScrapeByUrlRecord = {
                featureType: 'scrape_by_url',
                sourceUrl,
                detectedType,
                scrapedAt: new Date().toISOString(),
                data: record as ScrapeByUrlRecord['data'],
            };
            // Propagate PPE budget stop (false / SpendingLimitReachedError) to nested features.
            const keepGoing = await ctx.pushData(wrapped);
            urlCount += 1;
            total += 1;
            return keepGoing;
        };

        const nestedCtx: RunContext = {
            pushData: pushWrapper,
            log: ctx.log,
        };

        switch (detectedType) {
            case 'post': {
                const postId = parsePostId(sourceUrl);
                if (!postId) break;
                await runPostComments(
                    { ...input, enablePostComments: true, postUrls: [sourceUrl] },
                    client,
                    nestedCtx,
                );
                break;
            }
            case 'subreddit': {
                const subreddit = parseSubredditFromUrl(sourceUrl) ?? stripSubredditPrefix(sourceUrl);
                await runSubredditPosts(
                    {
                        ...input,
                        enableSubredditPosts: true,
                        subreddits: [subreddit],
                        postsPerSubreddit: input.scrapeMaxItems ?? input.maxItems ?? 25,
                    },
                    client,
                    nestedCtx,
                );
                break;
            }
            case 'user': {
                const username = parseUsernameFromUrl(sourceUrl) ?? stripUsernamePrefix(sourceUrl);
                await runUserProfile(
                    {
                        ...input,
                        enableUserProfile: true,
                        usernames: [username],
                        userContent: 'all',
                        itemsPerUser: input.scrapeMaxItems ?? input.maxItems ?? 25,
                    },
                    client,
                    nestedCtx,
                );
                break;
            }
            case 'search': {
                const query = extractSearchQuery(sourceUrl);
                if (!query) break;
                const subreddit = parseSubredditFromUrl(sourceUrl);
                await runSearch(
                    {
                        ...input,
                        enableSearch: true,
                        searchQueries: [query],
                        searchSubreddits: subreddit ? [subreddit] : [],
                        resultsPerQuery: input.scrapeMaxItems ?? input.maxItems ?? 25,
                    },
                    client,
                    nestedCtx,
                );
                break;
            }
            default: {
                await ctx.pushData({
                    featureType: 'scrape_by_url',
                    sourceUrl,
                    detectedType: 'unknown',
                    scrapedAt: new Date().toISOString(),
                    data: { message: 'Could not auto-detect Reddit page type for this URL.' },
                });
                total += 1;
            }
        }

        if (urlCount === 0 && detectedType !== 'unknown') {
            ctx.log.warning(`Scrape By URL produced no records for ${sourceUrl}`);
        }
    }

    ctx.log.info(`Scrape By URL total: ${total} record(s)`);
}
