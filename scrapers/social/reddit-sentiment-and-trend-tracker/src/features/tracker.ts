import { TrendAggregator } from '../aggregation/buckets.js';
import { TopContentTracker } from '../aggregation/topContent.js';
import { cursorSourceKey, type CursorStore } from '../cursor.js';
import { parseCommentListing } from '../parsers/comment.js';
import { mapListingPosts } from '../parsers/post.js';
import { SentimentEngine } from '../sentiment/engine.js';
import type {
    CommentRecord,
    MatchCandidate,
    MentionRecord,
    NormalizedInput,
    NormalizedTerm,
    PostRecord,
    RunContext,
} from '../types.js';
import { extractSnippet, keywordMatches } from '../utils/fields.js';
import { paginateListing } from '../utils/pagination.js';
import type { RedditClient } from '../utils/redditClient.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';

function searchScopes(subreddits: string[]): string[] {
    if (!subreddits.length || subreddits.includes('all')) return [''];
    return subreddits;
}

function passesSubredditFilters(subreddit: string | null, input: NormalizedInput): boolean {
    if (!subreddit) return true;
    const name = subreddit.toLowerCase();
    if (input.subredditDenylist.some((s) => s.toLowerCase() === name)) return false;
    if (input.subredditAllowlist.length && !input.subredditAllowlist.some((s) => s.toLowerCase() === name)) {
        return false;
    }
    return true;
}

function matchTerms(text: string, terms: NormalizedTerm[]): { term: string; aliases: string[] } | null {
    for (const term of terms) {
        const matched: string[] = [];
        for (const alias of term.aliases) {
            if (keywordMatches(text, [alias])) matched.push(alias);
        }
        if (matched.length) return { term: term.label, aliases: matched };
    }
    return null;
}

function postToCandidate(post: PostRecord, match: { term: string; aliases: string[] }): MatchCandidate {
    const text = `${post.title ?? ''} ${post.selftext ?? ''}`.trim();
    return {
        streamType: 'post',
        fullname: post.fullname,
        id: post.id,
        title: post.title,
        body: post.selftext,
        url: post.url,
        permalink: post.permalink,
        subreddit: post.subreddit,
        author: post.author,
        score: post.score,
        numComments: post.numComments,
        createdUtc: post.createdUtc,
        createdAtISO: post.createdAtISO,
        term: match.term,
        matchedAliases: match.aliases,
        text,
    };
}

function commentToCandidate(comment: CommentRecord, match: { term: string; aliases: string[] }): MatchCandidate {
    const text = comment.body ?? '';
    return {
        streamType: 'comment',
        fullname: comment.fullname,
        id: comment.id,
        title: null,
        body: comment.body,
        url: null,
        permalink: comment.permalink,
        subreddit: comment.subreddit,
        author: comment.author,
        score: comment.score,
        numComments: null,
        createdUtc: comment.createdUtc,
        createdAtISO: comment.createdAtISO,
        term: match.term,
        matchedAliases: match.aliases,
        text,
    };
}

export class MentionTracker {
    private readonly input: NormalizedInput;
    private readonly client: RedditClient;
    private readonly ctx: RunContext;
    private readonly sentiment: SentimentEngine;
    private readonly aggregator: TrendAggregator;
    private readonly topContent: TopContentTracker;
    private readonly cursor: CursorStore;
    private seenFullnames = new Set<string>();
    private emitted = 0;
    private spendingStop = false;

    constructor(input: NormalizedInput, client: RedditClient, ctx: RunContext, cursor: CursorStore) {
        this.input = input;
        this.client = client;
        this.ctx = ctx;
        this.cursor = cursor;
        this.sentiment = new SentimentEngine({
            preset: input.lexiconPreset,
            customLexicon: input.customLexicon,
            useLlm: input.useLlmSentiment,
            openaiApiKey: input.openaiApiKey,
            log: (message) => ctx.log.info(message),
        });
        this.aggregator = new TrendAggregator(input.interval);
        this.topContent = new TopContentTracker(input.topN);
    }

    get mentionsEmitted(): number {
        return this.emitted;
    }

    get spendingLimitReached(): boolean {
        return this.spendingStop;
    }

    private hitLimit(): boolean {
        return this.spendingStop || (this.input.maxItems > 0 && this.emitted >= this.input.maxItems);
    }

    /**
     * Push one row. Returns whether the caller should keep collecting.
     * `written` is true when the row was stored (including the last charged item).
     */
    private async pushRow(
        record: Parameters<RunContext['pushData']>[0],
    ): Promise<{ keepGoing: boolean; written: boolean }> {
        try {
            const keepGoing = await this.ctx.pushData(record);
            if (keepGoing === false) {
                this.spendingStop = true;
                return { keepGoing: false, written: true };
            }
            return { keepGoing: true, written: true };
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) {
                this.spendingStop = true;
                return { keepGoing: false, written: false };
            }
            throw error;
        }
    }

    async run(): Promise<void> {
        if (this.input.mode === 'search' || this.input.mode === 'both') {
            await this.runSearchMode();
        }
        if (!this.spendingStop && (this.input.mode === 'scan' || this.input.mode === 'both')) {
            await this.runScanMode();
        }

        if (!this.spendingStop && this.input.emitAggregates) {
            for (const bucket of this.aggregator.toRecords()) {
                const { keepGoing } = await this.pushRow(bucket);
                if (!keepGoing) break;
            }
        }

        if (!this.spendingStop) {
            for (const top of this.topContent.toRecords()) {
                const { keepGoing } = await this.pushRow(top);
                if (!keepGoing) break;
            }
        }

        this.ctx.log.info(
            `Tracker complete: ${this.emitted} mention(s) emitted` +
                (this.spendingStop ? ' (spending limit reached)' : ''),
        );
    }

    getBuckets() {
        return this.aggregator.toRecords();
    }

    private sourceKey(term: string, subredditScope: string, mode: 'search' | 'scan'): string {
        return cursorSourceKey(term, subredditScope, mode);
    }

    private passesIncremental(candidate: MatchCandidate, mode: 'search' | 'scan', subredditScope: string): boolean {
        return this.cursor.isNew(this.sourceKey(candidate.term, subredditScope, mode), candidate.fullname);
    }

    private shouldSkip(fullname: string): boolean {
        return this.seenFullnames.has(fullname);
    }

    private passesFilters(candidate: MatchCandidate): boolean {
        if (!passesSubredditFilters(candidate.subreddit, this.input)) return false;
        if ((candidate.score ?? 0) < this.input.minScore) return false;
        if (this.input.ignoreKeywords.length && keywordMatches(candidate.text, this.input.ignoreKeywords)) {
            return false;
        }
        return true;
    }

    private async processCandidate(
        candidate: MatchCandidate,
        mode: 'search' | 'scan',
        subredditScope: string,
    ): Promise<void> {
        if (this.hitLimit()) return;
        if (this.shouldSkip(candidate.fullname)) return;

        if (!this.passesIncremental(candidate, mode, subredditScope)) return;

        if (!this.passesFilters(candidate)) return;

        this.seenFullnames.add(candidate.fullname);
        this.cursor.observe(this.sourceKey(candidate.term, subredditScope, mode), candidate.fullname);

        const sentiment = await this.sentiment.score(candidate.text);
        this.aggregator.add(candidate, sentiment.score, sentiment.label);
        this.topContent.add(candidate, sentiment.score, sentiment.label);

        if (this.input.emitMentions) {
            const mention: MentionRecord = {
                featureType: 'mention',
                streamType: candidate.streamType,
                id: candidate.id,
                fullname: candidate.fullname,
                title: candidate.title,
                body: candidate.body,
                url: candidate.url,
                permalink: candidate.permalink,
                subreddit: candidate.subreddit,
                author: candidate.author,
                score: candidate.score,
                createdAtISO: candidate.createdAtISO,
                term: candidate.term,
                matchedAliases: candidate.matchedAliases,
                matchedSnippet: extractSnippet(candidate.text, candidate.matchedAliases[0] ?? candidate.term),
                sentimentScore: sentiment.score,
                sentimentLabel: sentiment.label,
                sentimentTerms: sentiment.terms,
                scrapedAt: new Date().toISOString(),
            };
            const { written } = await this.pushRow(mention);
            if (written) this.emitted += 1;
        }
    }

    private async tryProcessPost(post: PostRecord, mode: 'search' | 'scan', subredditScope: string): Promise<void> {
        if (this.input.stream === 'comments') return;
        const match = matchTerms(`${post.title ?? ''} ${post.selftext ?? ''}`, this.input.terms);
        if (!match) return;
        await this.processCandidate(postToCandidate(post, match), mode, subredditScope);
    }

    private async tryProcessComment(
        comment: CommentRecord,
        mode: 'search' | 'scan',
        subredditScope: string,
    ): Promise<void> {
        if (this.input.stream === 'posts') return;
        const match = matchTerms(comment.body ?? '', this.input.terms);
        if (!match) return;
        await this.processCandidate(commentToCandidate(comment, match), mode, subredditScope);
    }

    private effectiveSearchQueries(): string[] {
        if (this.input.searchQueries.length) return this.input.searchQueries;
        return this.input.terms.map((t) => t.aliases.join(' OR '));
    }

    private async runSearchMode(): Promise<void> {
        const queries = this.effectiveSearchQueries();
        const scopes = searchScopes(this.input.subreddits);
        const target = this.input.resultsPerTerm;

        for (const query of queries) {
            if (this.hitLimit()) break;
            for (const subreddit of scopes) {
                if (this.hitLimit()) break;
                const label = subreddit ? `r/${subreddit}` : 'site-wide';
                this.ctx.log.info(`Keyword search: "${query}" on ${label}`);

                if (this.input.stream !== 'comments') {
                    await paginateListing(
                        async (after, limit) => {
                            const path = subreddit ? `/r/${subreddit}/search` : '/search';
                            const payload = await this.client.getListing(path, {
                                q: query,
                                restrict_sr: subreddit ? 1 : 0,
                                sort: this.input.searchSort,
                                t: this.input.searchTime,
                                type: 'link',
                                limit,
                                after,
                            });
                            const posts = mapListingPosts(payload.data, 'mention', {
                                includeNsfw: this.input.includeNsfw,
                                includeRaw: this.input.includeRaw,
                                searchQuery: query,
                            });
                            return { items: posts, after: payload.data.after ?? null };
                        },
                        { targetCount: target, pageSize: 100 },
                        async (posts) => {
                            for (const post of posts) {
                                if (this.hitLimit()) return;
                                await this.tryProcessPost(post, 'search', subreddit);
                            }
                        },
                    );
                }

                if (this.hitLimit()) break;

                if (this.input.stream !== 'posts') {
                    await paginateListing(
                        async (after, limit) => {
                            const path = subreddit ? `/r/${subreddit}/search` : '/search';
                            const payload = await this.client.getListing(path, {
                                q: query,
                                restrict_sr: subreddit ? 1 : 0,
                                sort: this.input.searchSort,
                                t: this.input.searchTime,
                                type: 'comment',
                                limit,
                                after,
                            });
                            const parsed = parseCommentListing(payload.data, 'mention', {
                                includeRaw: this.input.includeRaw,
                            });
                            return { items: parsed.flat, after: payload.data.after ?? null };
                        },
                        { targetCount: target, pageSize: 100 },
                        async (comments) => {
                            for (const comment of comments) {
                                if (this.hitLimit()) return;
                                await this.tryProcessComment(comment, 'search', subreddit);
                            }
                        },
                    );
                }
            }
        }
    }

    private async runScanMode(): Promise<void> {
        const subreddits = this.input.subreddits.includes('all')
            ? ['all']
            : this.input.subreddits;
        const target = this.input.lookback;

        for (const subreddit of subreddits) {
            if (this.hitLimit()) break;
            this.ctx.log.info(`Subreddit scan: r/${subreddit} (lookback ${target})`);

            if (this.input.stream !== 'comments') {
                await paginateListing(
                    async (after, limit) => {
                        const path = subreddit === 'all' ? '/r/all/new' : `/r/${subreddit}/new`;
                        const payload = await this.client.getListing(path, { limit, after });
                        const posts = mapListingPosts(payload.data, 'mention', {
                            includeNsfw: this.input.includeNsfw,
                            includeRaw: this.input.includeRaw,
                        });
                        return { items: posts, after: payload.data.after ?? null };
                    },
                    { targetCount: target, pageSize: 100 },
                    async (posts) => {
                        for (const post of posts) {
                            if (this.hitLimit()) return;
                            await this.tryProcessPost(post, 'scan', subreddit);
                        }
                    },
                );
            }

            if (this.hitLimit()) break;

            if (this.input.stream !== 'posts') {
                await paginateListing(
                    async (after, limit) => {
                        const commentsPath = subreddit === 'all' ? '/r/all/comments' : `/r/${subreddit}/comments`;
                        const payload = await this.client.getListing(commentsPath, { limit, after });
                        const parsed = parseCommentListing(payload.data, 'mention', {
                            includeRaw: this.input.includeRaw,
                        });
                        return { items: parsed.flat, after: payload.data.after ?? null };
                    },
                    { targetCount: target, pageSize: 100 },
                    async (comments) => {
                        for (const comment of comments) {
                            if (this.hitLimit()) return;
                            await this.tryProcessComment(comment, 'scan', subreddit);
                        }
                    },
                );
            }
        }
    }
}

export async function runTracker(
    input: NormalizedInput,
    client: RedditClient,
    ctx: RunContext,
    cursor: CursorStore,
): Promise<MentionTracker> {
    const tracker = new MentionTracker(input, client, ctx, cursor);
    await tracker.run();
    return tracker;
}
