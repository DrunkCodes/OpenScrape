import type {
    CommentRecord,
    DatasetRecord,
    NormalizedInput,
    PostRecord,
    RunContext,
    RunSummary,
} from '../types.js';
import { parseCommentListing } from '../parsers/comment.js';
import { mapListingPosts } from '../parsers/post.js';
import { compareFullnames, isNewerFullname, normalizeUsernames } from '../utils/fields.js';
import { matchComment, matchPost, type MatchConfig } from '../utils/matching.js';
import { paginateListing } from '../utils/pagination.js';
import type { RedditClient } from '../utils/redditClient.js';
import { CursorStore, mergeCursors, type StreamKind } from '../utils/stateStore.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';
import { sendWebhookAlert } from '../utils/webhook.js';

interface MonitorCounters {
    matches: number;
    stopped: boolean;
    spendingLimitReached: boolean;
}

function authorAllowed(
    author: string | null | undefined,
    allowlist: string[],
    denylist: string[],
): boolean {
    const name = (author ?? '').toLowerCase();
    if (!name) return allowlist.length === 0;

    if (denylist.some((entry) => entry.toLowerCase() === name)) return false;
    if (allowlist.length && !allowlist.some((entry) => entry.toLowerCase() === name)) return false;
    return true;
}

function passesUpvotes(score: number | null | undefined, minUpvotes: number): boolean {
    if (minUpvotes <= 0) return true;
    return (score ?? 0) >= minUpvotes;
}

function trackNewest(current: string, candidate: string): string {
    if (!candidate) return current;
    if (!current) return candidate;
    return compareFullnames(candidate, current) > 0 ? candidate : current;
}

function resolveCursor(input: NormalizedInput, storedCursor: string): string {
    if (input.runMode === 'once') {
        return input.sinceId;
    }
    return mergeCursors(input.sinceId, storedCursor);
}

export async function runKeywordMonitor(
    input: NormalizedInput,
    client: RedditClient,
    ctx: RunContext,
    cursorStore: CursorStore,
): Promise<RunSummary> {
    const matchConfig: MatchConfig = {
        keywords: input.keywords,
        ignoreKeywords: input.ignoreKeywords,
        matchMode: input.matchMode,
        caseSensitive: input.caseSensitive,
    };

    const allowlist = normalizeUsernames(input.authorAllowlist);
    const denylist = normalizeUsernames(input.authorDenylist);
    const counters: MonitorCounters = { matches: 0, stopped: false, spendingLimitReached: false };
    const persistCursors = input.runMode === 'scheduled_monitor';

    if (input.runMode === 'once') {
        ctx.log.info('Run mode: one-off — scanning and returning results');
    } else {
        ctx.log.info('Run mode: scheduled monitor — returning only new matches since last run');
    }

    const emitMatch = async (record: DatasetRecord): Promise<boolean> => {
        // Push + charge PPE event per match (Actor.charge / pushData(eventName)).
        try {
            const keepGoing = await ctx.pushData(record);
            counters.matches += 1;

            if (input.webhookUrl) {
                await sendWebhookAlert(input.webhookUrl, input.webhookFormat, record, ctx.log.info);
            }

            if (keepGoing === false) {
                counters.stopped = true;
                counters.spendingLimitReached = true;
                ctx.log.info('User spending limit reached — stopping further collection.');
                return false;
            }
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) {
                counters.stopped = true;
                counters.spendingLimitReached = true;
                ctx.log.info('User spending limit reached — stopping further collection.');
                return false;
            }
            throw error;
        }

        if (input.maxMatches > 0 && counters.matches >= input.maxMatches) {
            counters.stopped = true;
            ctx.log.info(`Reached maxMatches limit (${input.maxMatches}) — stopping early`);
            return false;
        }

        return true;
    };

    const scopeLabel = input.watchScope === 'all_reddit' ? 'all of Reddit (r/all)' : `${input.subreddits.length} subreddit(s)`;

    for (const subreddit of input.subreddits) {
        if (counters.stopped) break;

        ctx.log.info(`Scanning r/${subreddit} — ${scopeLabel}, stream=${input.stream}, lookback=${input.lookback}`);

        if (input.stream === 'comments' || input.stream === 'both') {
            if (counters.stopped) break;
            await scanComments(
                subreddit,
                input,
                client,
                ctx,
                cursorStore,
                matchConfig,
                allowlist,
                denylist,
                counters,
                emitMatch,
                persistCursors,
            );
        }

        if (input.stream === 'posts' || input.stream === 'both') {
            if (counters.stopped) break;
            await scanPosts(
                subreddit,
                input,
                client,
                ctx,
                cursorStore,
                matchConfig,
                allowlist,
                denylist,
                counters,
                emitMatch,
                persistCursors,
            );
        }
    }

    ctx.log.info(
        `Keyword monitor finished: ${counters.matches} match(es)` +
            (counters.spendingLimitReached ? ' (spending limit reached)' : ''),
    );

    return {
        matches: counters.matches,
        spendingLimitReached: counters.spendingLimitReached,
    };
}

async function scanComments(
    subreddit: string,
    input: NormalizedInput,
    client: RedditClient,
    ctx: RunContext,
    cursorStore: CursorStore,
    matchConfig: MatchConfig,
    allowlist: string[],
    denylist: string[],
    counters: MonitorCounters,
    emitMatch: (record: DatasetRecord) => Promise<boolean>,
    persistCursors: boolean,
): Promise<void> {
    const stream: StreamKind = 'comments';
    const storedCursor = persistCursors ? await cursorStore.getCursor(subreddit, stream) : '';
    const cursor = resolveCursor(input, storedCursor);
    let newestSeen = cursor;

    await paginateListing(
        async (after, limit) => {
            const payload = await client.getListing(`/r/${subreddit}/comments`, { limit, after });
            const parsed = parseCommentListing(payload.data, 'keyword_monitor', { includeRaw: input.includeRaw });
            return { items: parsed.flat, after: payload.data.after ?? null };
        },
        { targetCount: input.lookback, pageSize: 100 },
        async (comments) => {
            for (const comment of comments) {
                if (counters.stopped) return;
                newestSeen = trackNewest(newestSeen, comment.fullname);

                if (cursor && !isNewerFullname(comment.fullname, cursor)) continue;
                if (!passesUpvotes(comment.score, input.minUpvotes)) continue;
                if (!authorAllowed(comment.author, allowlist, denylist)) continue;

                const match = matchComment(comment.body ?? '', matchConfig);
                if (!match) continue;

                const record: CommentRecord = {
                    ...comment,
                    featureType: 'keyword_monitor',
                    matchedKeywords: match.matchedKeywords,
                    matchedSnippet: match.matchedSnippet,
                    matchedIn: match.matchedIn,
                };

                const shouldContinue = await emitMatch(record);
                if (!shouldContinue) return;
            }
        },
    );

    if (persistCursors && newestSeen && newestSeen !== cursor) {
        await cursorStore.updateCursor(subreddit, stream, newestSeen);
        ctx.log.info(`Updated progress for r/${subreddit} (comments)`);
    }
}

async function scanPosts(
    subreddit: string,
    input: NormalizedInput,
    client: RedditClient,
    ctx: RunContext,
    cursorStore: CursorStore,
    matchConfig: MatchConfig,
    allowlist: string[],
    denylist: string[],
    counters: MonitorCounters,
    emitMatch: (record: DatasetRecord) => Promise<boolean>,
    persistCursors: boolean,
): Promise<void> {
    const stream: StreamKind = 'posts';
    const storedCursor = persistCursors ? await cursorStore.getCursor(subreddit, stream) : '';
    const cursor = resolveCursor(input, storedCursor);
    let newestSeen = cursor;

    await paginateListing(
        async (after, limit) => {
            const payload = await client.getListing(`/r/${subreddit}/new`, { limit, after });
            const mapped = mapListingPosts(payload.data, 'keyword_monitor', {
                includeNsfw: input.includeNsfw,
                includeRaw: input.includeRaw,
            });
            return { items: mapped, after: payload.data.after ?? null };
        },
        { targetCount: input.lookback, pageSize: 100 },
        async (posts) => {
            for (const post of posts) {
                if (counters.stopped) return;
                newestSeen = trackNewest(newestSeen, post.fullname);

                if (cursor && !isNewerFullname(post.fullname, cursor)) continue;
                if (!passesUpvotes(post.score, input.minUpvotes)) continue;
                if (!authorAllowed(post.author, allowlist, denylist)) continue;

                const match = matchPost(post.title ?? '', post.selftext ?? '', matchConfig, input.titleOnly);
                if (!match) continue;

                const record: PostRecord = {
                    ...post,
                    featureType: 'keyword_monitor',
                    matchedKeywords: match.matchedKeywords,
                    matchedSnippet: match.matchedSnippet,
                    matchedIn: match.matchedIn,
                };

                const shouldContinue = await emitMatch(record);
                if (!shouldContinue) return;
            }
        },
    );

    if (persistCursors && newestSeen && newestSeen !== cursor) {
        await cursorStore.updateCursor(subreddit, stream, newestSeen);
        ctx.log.info(`Updated progress for r/${subreddit} (posts)`);
    }
}
