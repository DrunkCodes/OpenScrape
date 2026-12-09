/**
 * Shared per-pro pipeline used by every feature.
 *
 * Enrichment is always in place: the pro's own row gains the full detail
 * fields (detailsFetched = true). Nothing is filtered — a pro with missing
 * details is still exported, so output stays complete and run length stays
 * predictable.
 *
 * Rows are claimed first (so the global cap can never be overshot), enriched in
 * parallel, and written the moment each one is ready. Output streams; RAM stays
 * flat; a batch never waits on its slowest member to publish the fast ones.
 */
import type { NormalizedInput, ProFeatureType, ProRecord, ReviewRecord, RunContext } from '../types.js';
import type { RunState } from './runState.js';
import type { ThumbtackClient } from './thumbtackClient.js';
import { LogMessages } from './actorLog.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from './concurrency.js';
import { latestReviewDate, mapProfile, mergeProfileIntoRecord, nowIso, proSlugFromPath, toProfileUrl } from './mapping.js';

export interface PipelineDeps {
    client: ThumbtackClient;
    ctx: RunContext;
    state: RunState;
    input: NormalizedInput;
}

export interface EnrichResult {
    record: ProRecord;
    reviews: ReviewRecord[];
}

/** Adds the published detail fields to the same row; never throws. */
export async function enrichPro(record: ProRecord, deps: PipelineDeps): Promise<EnrichResult> {
    if (!deps.input.enableLeadDetails) return { record, reviews: [] };

    try {
        const profile = await deps.client.getProfile(record.profileUrl);
        if (!profile || !profile.graph.length) return { record, reviews: [] };

        const mapped = mapProfile(profile.graph, record.profileUrl, {
            proId: record.proId ?? null,
            category: record.category ?? null,
        });
        return { record: mergeProfileIntoRecord(record, mapped, mapped.reviews), reviews: mapped.reviews };
    } catch {
        deps.ctx.log.warning(LogMessages.enrichFailed(record.proId ?? record.name));
        return { record, reviews: [] };
    }
}

/**
 * Claim, enrich in parallel, and stream one batch of pros.
 * @returns how many rows were accepted for output.
 */
export async function publishProBatch(
    records: ProRecord[],
    deps: PipelineDeps,
    maxItems: number,
): Promise<number> {
    const claimed: ProRecord[] = [];
    for (const record of records) {
        const key = record.proId ?? record.profileUrl;
        const slot = await deps.state.claimSlot(maxItems, key);
        if (slot === 'stop') break;
        if (slot === 'ok') claimed.push(record);
    }

    if (!claimed.length) return 0;

    deps.ctx.log.info(
        deps.input.enableLeadDetails
            ? LogMessages.enrichStart(claimed.length)
            : `Exporting ${claimed.length} pro(s)…`,
    );

    let accepted = 0;
    let finished = 0;
    await mapWithConcurrency(claimed, DETAIL_CONCURRENCY, async (record) => {
        if (deps.ctx.spendingLimitReached) return;
        const { record: enriched } = await enrichPro(record, deps);
        const ok = await deps.ctx.pushData(enriched, enriched.proId ?? enriched.profileUrl);
        finished += 1;
        if (ok) accepted += 1;
        if (finished % 5 === 0 || finished === claimed.length) {
            deps.ctx.log.info(`Exported: ${finished}/${claimed.length} pro(s).`);
        }
    });

    if (accepted) deps.ctx.log.info(LogMessages.enrichDone(accepted));
    return accepted;
}

/** Single-row convenience wrapper (explicit link lookups). */
export async function publishPro(
    record: ProRecord,
    deps: PipelineDeps,
    maxItems: number,
): Promise<number> {
    return publishProBatch([record], deps, maxItems);
}

/** Build a complete pro row when the run started from a profile link itself. */
export function mapStandaloneProfile(
    graph: Record<string, unknown>[],
    profileUrl: string,
    featureType: ProFeatureType,
): { record: ProRecord; reviews: ReviewRecord[] } {
    const url = toProfileUrl(profileUrl);
    const mapped = mapProfile(graph, url, { proId: null, category: null });
    const address = mapped.city && mapped.state ? `${mapped.city}, ${mapped.state}` : null;

    const base: ProRecord = {
        type: 'pro',
        featureType,
        platform: 'thumbtack',
        name: mapped.name ?? 'Unknown pro',
        profileUrl: url,
        proId: null,
        slug: proSlugFromPath(url),

        category: null,
        categorySlug: null,
        services: [],
        serviceAreas: address ? [address] : [],

        city: mapped.city ?? null,
        state: mapped.state ?? null,
        zipCode: mapped.zipCode ?? null,
        location: address,

        rating: mapped.rating ?? null,
        reviewCount: mapped.reviewCount ?? null,
        reviewQualifier: null,
        publishedReviewCount: mapped.reviews.length,
        latestReviewDate: latestReviewDate(mapped.reviews),

        badges: [],
        isTopPro: null,
        isLicensed: null,
        isBackgroundChecked: null,

        hiresCount: null,
        responseTimeHours: null,
        startingPrice: null,
        priceSource: null,
        highlightedReview: null,
        thumbnailUrl: mapped.thumbnailUrl ?? null,

        description: mapped.description ?? null,
        businessType: mapped.businessType ?? null,
        foundingYear: null,
        numberOfEmployees: null,

        searchCategory: null,
        searchLocation: null,
        searchTaskIndex: null,
        searchTaskLabel: null,
        position: null,
        detailsFetched: true,
        scrapedAt: nowIso(),
    };

    return { record: base, reviews: mapped.reviews };
}
