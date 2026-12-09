/**
 * Validate input and dispatch enabled features.
 */

import type { ApiClient } from './clients/apiClient.js';
import { createAuthClient } from './clients/authClient.js';
import type { AuthClient } from './clients/authClient.js';
import { normalizeInput } from './normalizeInput.js';
import {
    runAnalytics,
    runCommunities,
    runDmInbox,
    runEngagers,
    runFriendship,
    runLists,
    runNetwork,
    runNotifications,
    runScrapeByUrl,
    runSearch,
    runSpaces,
    runTranslate,
    runTweetDetails,
    runUserProfiles,
    runUserTweets,
} from './features/index.js';
import type { ActorInput, DatasetRecord, NormalizedInput, RunContext, RunLogger, RunSummary } from './types.js';
import { isXUrl } from './utils/urlParser.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { evaluatePaywall } from './utils/paywall.js';

const PROXY_RE = /^[^:]+:\d+@[^:]+:.+$/;

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableSearch) features.push('search');
    if (input.enableUserProfiles) features.push('user_profile');
    if (input.enableUserTweets) features.push('user_tweets');
    if (input.enableTweetDetails) features.push('tweet_details');
    if (input.enableEngagers) features.push('engagers');
    if (input.enableNetwork) features.push('network');
    if (input.enableFriendship) features.push('friendship');
    if (input.enableLists) features.push('lists');
    if (input.enableCommunities) features.push('communities');
    if (input.enableSpaces) features.push('spaces');
    if (input.enableTranslate) features.push('translate');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    if (input.enableNotifications) features.push('notifications');
    if (input.enableAnalytics) features.push('analytics');
    if (input.enableDmInbox) features.push('dm_inbox');
    return features;
}

export function validateInput(input: NormalizedInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox.');
    }

    if (input.enableSearch) {
        if (!input.searchQueries.length && !input.searchTerms.length) {
            throw new Error('Search is enabled but searchQueries and searchTerms are both empty.');
        }
    }

    if (input.enableUserProfiles) {
        if (!input.profileUsernames.length && !input.profileUserIds.length) {
            throw new Error('User Profiles is enabled but profileUsernames/profileUserIds is empty.');
        }
    }

    if (input.enableUserTweets) {
        if (!input.timelineUsernames.length && !input.timelineUserIds.length) {
            throw new Error('User Tweets is enabled but timelineUsernames/timelineUserIds is empty.');
        }
    }

    if (input.enableTweetDetails) {
        if (!input.tweetIds.length && !input.tweetUrls.length) {
            throw new Error('Tweet Details is enabled but tweetIds/tweetUrls is empty.');
        }
    }

    if (input.enableEngagers) {
        if (!input.engagerTweetIds.length) {
            throw new Error('Engagers is enabled but engagerTweetIds/engagerTweetUrls is empty.');
        }
    }

    if (input.enableNetwork) {
        if (!input.networkUsernames.length && !input.networkUserIds.length) {
            throw new Error('Network is enabled but networkUsernames/networkUserIds is empty.');
        }
    }

    if (input.enableFriendship) {
        if (!input.friendshipPairs.length) {
            throw new Error('Friendship is enabled but friendshipPairs is empty.');
        }
    }

    if (input.enableLists) {
        if (!input.listIds.length && !input.listUrls.length) {
            throw new Error('Lists is enabled but listIds/listUrls is empty.');
        }
    }

    if (input.enableCommunities) {
        const hasIds = input.communityIds.length > 0 || input.communityUrls.length > 0;
        const hasSearch = input.communitySearchQueries.length > 0;
        if (!hasIds && !hasSearch) {
            throw new Error(
                'Communities is enabled but communityIds/communityUrls/communitySearchQueries is empty.',
            );
        }
    }

    if (input.enableSpaces) {
        if (!input.spaceIds.length && !input.spaceUrls.length) {
            throw new Error('Spaces is enabled but spaceIds/spaceUrls is empty.');
        }
    }

    if (input.enableTranslate) {
        if (!input.translateTweetIds.length) {
            throw new Error('Translate is enabled but translateTweetIds/translateTweetUrls is empty.');
        }
    }

    if (input.enableScrapeByUrl) {
        if (!input.scrapeUrls.length) {
            throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
        }
        for (const url of input.scrapeUrls) {
            if (!isXUrl(url)) {
                throw new Error(`Invalid X URL: ${url}`);
            }
        }
    }

    const trackB =
        input.enableNotifications || input.enableAnalytics || input.enableDmInbox;
    if (trackB) {
        if (!input.authToken) {
            throw new Error(
                'Account-data features (Notifications, Analytics, DM Inbox) require your X auth token. Fill the "X auth token" field with your account\'s auth_token cookie.',
            );
        }
        if (!input.userProxy) {
            throw new Error(
                'Account-data features require a sticky proxy. Fill the Proxy host/port/username/password fields (or the advanced full proxy string). Apify rotating proxy is not used, for logged-in account safety.',
            );
        }
        if (!PROXY_RE.test(input.userProxy)) {
            throw new Error(
                'Your proxy details are incomplete or malformed. Provide host, port, username, and password (they assemble to host:port@user:pass, e.g. proxy.example.com:8080@myuser:mypass).',
            );
        }
        if (input.enableDmInbox && !input.ct0) {
            throw new Error('DM Inbox requires ct0 (your X CSRF cookie) in addition to authToken.');
        }
    }
}

/**
 * Outer push callback: return `false` when the user's PPE budget is exhausted
 * so the runner can stop collecting (features abort via SpendingLimitReachedError).
 */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export async function runActor(
    rawInput: ActorInput,
    client: ApiClient,
    pushData: PushDataFn,
    log: RunLogger,
): Promise<RunSummary> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const enabled = getEnabledFeatures(input);
    log.info(`Enabled features: ${enabled.join(', ')}`);

    // Free-tier paywall: evaluated right after input validation, before any
    // scraping or per-result charging. Local dev (no platform env vars) and
    // paying users are never gated.
    const paywall = evaluatePaywall();

    if (paywall.blocked) {
        log.warning(
            'Free Apify plan detected — this Actor requires a paid Apify plan. No data was collected for this run.',
        );
        return {
            enabledFeatures: enabled,
            recordCounts: {},
            upstreamRequestCount: 0,
            errors: [],
            spendingLimitReached: false,
            paywall,
        };
    }

    if (paywall.isPaying) {
        log.info('Paying user — full output.');
    }

    if (paywall.limited && paywall.freeTierMaxItems !== null) {
        // Free sample mode: clamp the global ceiling and per-account caps
        // so free users only receive a small sample of results.
        input.maxItems = Math.min(input.maxItems, paywall.freeTierMaxItems);
        if (paywall.freeTierMaxUsersPerAccount !== null) {
            const perAccount = paywall.freeTierMaxUsersPerAccount;
            input.profileUsernames = input.profileUsernames.slice(0, perAccount);
            input.profileUserIds = input.profileUserIds.slice(0, perAccount);
            input.timelineUsernames = input.timelineUsernames.slice(0, perAccount);
            input.timelineUserIds = input.timelineUserIds.slice(0, perAccount);
            input.networkUsernames = input.networkUsernames.slice(0, perAccount);
            input.networkUserIds = input.networkUserIds.slice(0, perAccount);
        }
        log.info(
            `Free-tier limits applied: maxItems=${input.maxItems}, maxUsersPerAccount=${paywall.freeTierMaxUsersPerAccount}. Upgrade to a paid Apify plan for the full output.`,
        );
    }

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
        },
        log,
    };
    const recordCounts: Record<string, number> = {};
    const errors: string[] = [];

    let authClient: AuthClient | undefined;
    const getAuthClient = (): AuthClient => {
        if (!authClient) {
            authClient = createAuthClient({
                authToken: input.authToken,
                ct0: input.ct0,
                userProxy: input.userProxy,
                retry: {
                    maxRetries: input.maxRetries,
                    baseDelayMs: input.retryBaseDelayMs,
                    maxDelayMs: input.retryMaxDelayMs,
                },
            });
        }
        return authClient;
    };

    const runFeature = async (key: string, fn: () => Promise<number>) => {
        if (spendingLimitReached) return;
        try {
            const count = await fn();
            recordCounts[key] = (recordCounts[key] ?? 0) + count;
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) {
                return;
            }
            const msg = error instanceof Error ? error.message : String(error);
            errors.push(`${key}: ${msg}`);
            log.error(`Feature ${key} failed: ${msg}`);
        }
    };

    if (input.enableSearch) await runFeature('search', () => runSearch(input, client, ctx));
    if (input.enableUserProfiles) await runFeature('user_profile', () => runUserProfiles(input, client, ctx));
    if (input.enableUserTweets) await runFeature('user_tweets', () => runUserTweets(input, client, ctx));
    if (input.enableTweetDetails) await runFeature('tweet_details', () => runTweetDetails(input, client, ctx));
    if (input.enableEngagers) await runFeature('engagers', () => runEngagers(input, client, ctx));
    if (input.enableNetwork) await runFeature('network', () => runNetwork(input, client, ctx));
    if (input.enableFriendship) await runFeature('friendship', () => runFriendship(input, client, ctx));
    if (input.enableLists) await runFeature('lists', () => runLists(input, client, ctx));
    if (input.enableCommunities) await runFeature('communities', () => runCommunities(input, client, ctx));
    if (input.enableSpaces) await runFeature('spaces', () => runSpaces(input, client, ctx));
    if (input.enableTranslate) await runFeature('translate', () => runTranslate(input, client, ctx));
    if (input.enableScrapeByUrl) await runFeature('scrape_by_url', () => runScrapeByUrl(input, client, ctx));
    if (input.enableNotifications) {
        await runFeature('notifications', () => runNotifications(input, getAuthClient(), ctx));
    }
    if (input.enableAnalytics) {
        await runFeature('analytics', () => runAnalytics(input, getAuthClient(), ctx));
    }
    if (input.enableDmInbox) {
        await runFeature('dm_inbox', () => runDmInbox(input, getAuthClient(), ctx));
    }

    const authRequests = authClient?.upstreamRequestCount ?? 0;

    return {
        enabledFeatures: enabled,
        recordCounts,
        upstreamRequestCount: client.upstreamRequestCount + authRequests,
        errors,
        spendingLimitReached,
        paywall,
    };
}
