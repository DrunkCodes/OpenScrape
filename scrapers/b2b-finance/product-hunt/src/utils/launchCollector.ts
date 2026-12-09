/**
 * Launch collection core — shared by all modes.
 *
 * Flow per launch: discover (feed) → optional full details → optional lead
 * details → push immediately (streaming). Parallel enrichment keeps runs fast
 * while RAM stays light on long scrapes.
 */

import type { FeatureType, LaunchRecord, NormalizedInput, RunContext } from '../types.js';
import type { PhClient } from './phClient.js';
import { PhClientError } from './phClient.js';
import { parseLaunchPage } from './launchPage.js';
import { collectLeadDetails } from './leadDetails.js';
import { ENRICH_CONCURRENCY, mapWithConcurrency, sleep } from './concurrency.js';
import type { RunState } from './runState.js';

export interface LaunchCandidate {
    postId: string | null;
    productName: string;
    tagline: string | null;
    productUrl: string;
    outboundLinkUrl: string | null;
    authorName: string | null;
    publishedAt: string | null;
    /** Launch score from the feed when the discovery source provides it. */
    feedUpvotes?: number | null;
}

/** True when the name/tagline matches a keyword (used by keyword search). */
export function matchesKeyword(candidate: LaunchCandidate, keywords: string[]): boolean {
    if (!keywords.length) return true;
    const haystack = `${candidate.productName} ${candidate.tagline ?? ''}`.toLowerCase();
    return keywords.some((keyword) => haystack.includes(keyword.toLowerCase()));
}

/**
 * Collect one launch: base record → optional full details → optional lead
 * details. Enrichment failures are non-fatal: the base record is always pushed.
 * Returns false when the run should stop.
 */
export async function enrichAndPush(
    input: NormalizedInput,
    client: PhClient,
    ctx: RunContext,
    candidate: LaunchCandidate,
    featureType: FeatureType,
    context: { searchKeyword?: string | null; searchCategory?: string | null } = {},
): Promise<boolean> {
    const record: LaunchRecord = {
        featureType,
        source: 'feed',
        scrapedAt: new Date().toISOString(),
        postId: candidate.postId,
        productName: candidate.productName,
        tagline: candidate.tagline,
        productUrl: candidate.productUrl,
        websiteUrl: null,
        description: null,
        topics: [],
        upvotes: candidate.feedUpvotes ?? null,
        commentsCount: null,
        rating: null,
        reviewCount: null,
        featuredAt: null,
        publishedAt: candidate.publishedAt,
        authorName: candidate.authorName,
        logoUrl: null,
        screenshotUrls: [],
        lead: null,
        searchKeyword: context.searchKeyword ?? null,
        searchCategory: context.searchCategory ?? null,
    };

    // --- Full product details -------------------------------------------------
    if (input.enableProductDetails) {
        try {
            const html = await client.fetchText(candidate.productUrl, {
                referer: 'https://www.producthunt.com/',
            });
            const details = parseLaunchPage(html);
            if (details.description) record.description = details.description;
            if (details.websiteUrl) record.websiteUrl = details.websiteUrl;
            if (details.topics.length) record.topics = details.topics;
            if (details.upvotes != null) record.upvotes = details.upvotes;
            if (details.commentsCount != null) record.commentsCount = details.commentsCount;
            if (details.rating != null) record.rating = details.rating;
            if (details.reviewCount != null) record.reviewCount = details.reviewCount;
            if (details.featuredAt) record.featuredAt = details.featuredAt;
            if (details.makerName || details.makerUsername) {
                record.lead = {
                    makerName: details.makerName,
                    makerHeadline: details.makerHeadline,
                    makerUsername: details.makerUsername,
                    makerProfileUrl: null,
                    email: null,
                    phone: null,
                    socials: {
                        twitter: null,
                        linkedin: null,
                        github: null,
                        facebook: null,
                        instagram: null,
                        youtube: null,
                    },
                    websiteUrl: details.websiteUrl,
                    leadFound: false,
                };
            }
            if (details.logoUrl) record.logoUrl = details.logoUrl;
            if (details.screenshotUrls.length) record.screenshotUrls = details.screenshotUrls;
            record.source = 'feed+details';
        } catch (error) {
            if (error instanceof PhClientError && error.statusCode === 429) {
                await sleep(1_500);
            }
            // Keep the discovery-level record — enrichment is best-effort.
        }
    }

    // --- Lead details (enrichment, never a filter) ----------------------------
    if (input.enableLeadDetails) {
        try {
            const lead = await collectLeadDetails(client, {
                websiteUrl: record.websiteUrl,
                makerName: record.lead?.makerName ?? null,
                makerHeadline: record.lead?.makerHeadline ?? null,
                makerUsername: record.lead?.makerUsername ?? null,
            });
            record.lead = lead;
            if (lead.websiteUrl && !record.websiteUrl) record.websiteUrl = lead.websiteUrl;
        } catch {
            // Lead details stay null — the launch is still exported.
        }
    }

    // --- Streamed push ---------------------------------------------------------
    const dedupeKey = candidate.postId ? `post:${candidate.postId}` : `url:${candidate.productUrl}`;
    return await ctx.pushData(record, dedupeKey);
}

/**
 * Push a batch of candidates with bounded parallel enrichment.
 * Returns false when the run should stop (max items or spending limit).
 */
export async function enrichAndPushBatch(
    input: NormalizedInput,
    client: PhClient,
    ctx: RunContext,
    state: RunState,
    candidates: LaunchCandidate[],
    featureType: FeatureType,
    context: { searchKeyword?: string | null; searchCategory?: string | null } = {},
): Promise<boolean> {
    // Keep the batch within the run's remaining capacity.
    const room = Math.max(0, state.maxItemsLimit - (await state.getTotalPushed()));
    const withinLimit = room > 0 ? candidates.slice(0, Math.max(room, 1)) : [];
    if (!withinLimit.length) return false;

    const outcomes = await mapWithConcurrency(
        withinLimit,
        ENRICH_CONCURRENCY,
        async (candidate) => enrichAndPush(input, client, ctx, candidate, featureType, context),
    );
    // Stop the mode when any write signals the run is done.
    return outcomes.every((ok) => ok !== false);
}
