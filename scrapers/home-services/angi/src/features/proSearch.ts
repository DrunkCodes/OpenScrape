/**
 * Pro search — the primary feature.
 *
 * Reads trade + city result pages, then streams businesses out in small chunks
 * so the dataset grows live and memory stays bounded on large runs.
 *
 * Profile details, lead details, and reviews all ENRICH the same row (or add
 * review rows) — they never filter businesses out, so the number of exported
 * businesses is predictable no matter how much enrichment the user enabled.
 */
import type { DatasetRecord, NormalizedInput, ProRecord, ReviewRecord, RunLogger } from '../types.js';
import type { AngiClient } from '../utils/angiClient.js';
import { LogMessages } from '../utils/actorLog.js';
import { TradeResolver } from '../utils/categories.js';
import { jitterPause, makeLimiter } from '../utils/concurrency.js';
import {
    countProfileLinks,
    mergeLeadDetails,
    mergeProfile,
    parseProfilePage,
    parseReviewsPage,
    parseTradePage,
    type ProfileDetails,
} from '../utils/mapping.js';
import { discoverWebsiteAndContacts } from '../utils/leadDiscovery.js';
import { RunState } from '../utils/runState.js';
import { tradePageUrl } from '../utils/slugs.js';

/**
 * Rows run through one shared pipeline: each row is enriched and pushed the
 * moment a worker frees up, and the next result page is fetched while earlier
 * rows are still being enriched. Wall-clock time then tracks the slowest
 * single business instead of the sum of every phase.
 */

export interface FeatureContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: RunLogger;
    state: { canContinue: () => boolean; stop: () => void };
}

interface EnrichmentOptions {
    input: NormalizedInput;
    client: AngiClient;
    ctx: FeatureContext;
    state: RunState;
    /**
     * Review page 1 lives on the profile page itself, so the HTML already read
     * for the business details is reused instead of fetched a second time.
     * Entries are consumed (and dropped) as soon as a row's reviews run, which
     * keeps memory flat on large runs.
     */
    reviewFirstPage: Map<string, ReviewRecord[]>;
}

/** Read the business profile once — it also serves as review page 1. */
async function readProfile(record: ProRecord, options: EnrichmentOptions): Promise<ProfileDetails | null> {
    const { client, ctx, input } = options;
    try {
        const page = await client.fetchPage(record.profileUrl);
        if (page.ok) {
            if (input.enableReviews) {
                try {
                    options.reviewFirstPage.set(
                        record.profileUrl,
                        parseReviewsPage(page.body, {
                            proId: record.proId,
                            proName: record.name,
                            profileUrl: record.profileUrl,
                            category: record.category,
                            location: record.location,
                        }).items,
                    );
                } catch {
                    // Reviews stay best effort — the business row is unaffected.
                }
            }
            return parseProfilePage(page.body, record.category);
        }
    } catch {
        // Best effort — the search card is still exported.
    }
    ctx.log.warning(LogMessages.profileFailed(record.name));
    return null;
}

/**
 * Enrich one business in place: full profile details when enabled, then a
 * verified website plus public contact details when lead details are enabled.
 * One profile read serves both, and nothing is ever dropped.
 */
async function enrichRow(
    record: ProRecord,
    options: EnrichmentOptions,
    wantsProfile: boolean,
    wantsLeads: boolean,
): Promise<ProRecord> {
    const { client } = options;
    let row = record;

    if (wantsProfile || wantsLeads) {
        const details = await readProfile(record, options);
        if (details) {
            row = wantsProfile
                ? mergeProfile(record, details)
                : details.website
                  ? { ...record, website: details.website, scrapedAt: new Date().toISOString() }
                  : record;
        }
    }

    if (!wantsLeads) return row;

    try {
        const found = await discoverWebsiteAndContacts(client, {
            name: row.name,
            city: row.city || row.areaServed?.split(',')[0]?.trim() || undefined,
            state: row.state ?? undefined,
            category: row.categoryLabel || row.category || undefined,
            websiteHint: row.website ?? undefined,
        });
        if (found.website || found.emails.length || found.phones.length) {
            row = mergeLeadDetails(row, found);
        }
    } catch {
        // Best effort — the business row is still exported.
    }
    return row;
}

/** Collect a business's public reviews as their own rows. */
async function collectReviews(record: ProRecord, options: EnrichmentOptions): Promise<void> {
    const { client, ctx, input, state } = options;
    const wanted = Math.min(input.maxReviewsPerBusiness, 200);
    if (wanted < 1) return;

    const maxPages = Math.min(Math.ceil(wanted / 25), 20);
    let gathered = 0;

    for (let page = 1; page <= maxPages; page += 1) {
        if (!ctx.state.canContinue() || !(await state.canContinue(input.maxItems)) || gathered >= wanted) break;

        let items: ReviewRecord[];
        const cachedFirstPage = page === 1 ? options.reviewFirstPage.get(record.profileUrl) : undefined;
        if (cachedFirstPage) {
            options.reviewFirstPage.delete(record.profileUrl);
            items = cachedFirstPage;
        } else {
            const url = page > 1 ? `${record.profileUrl}?page=${page}` : record.profileUrl;
            try {
                const outcome = await client.fetchPage(url);
                if (!outcome.ok) break;
                items = parseReviewsPage(outcome.body, {
                    proId: record.proId,
                    proName: record.name,
                    profileUrl: record.profileUrl,
                    category: record.category,
                    location: record.location,
                }).items;
            } catch {
                ctx.log.warning(LogMessages.reviewsFailed(record.name));
                break;
            }
        }

        if (!items.length) break;

        for (const review of items) {
            if (gathered >= wanted) break;
            if (!ctx.state.canContinue() || !(await state.canContinue(input.maxItems))) break;
            const key = `review:${review.reviewId ?? `${record.profileUrl}:${review.author ?? ''}:${review.dateText ?? ''}:${(review.body ?? '').slice(0, 40)}`}`;
            const slot = await state.claimSlot(input.maxItems, key);
            if (slot === 'stop') return;
            if (slot === 'skip') continue;
            const ok = await ctx.pushData(review as unknown as DatasetRecord, key);
            if (!ok) {
                await state.releaseSlot(key);
                ctx.state.stop();
                return;
            }
            gathered += 1;
        }

        // The directory reports the full total, so a short page means the end.
        if (items.length < 25) break;
        await jitterPause(200, 500);
    }
}

export async function runProSearchFeature(
    input: NormalizedInput,
    client: AngiClient,
    ctx: FeatureContext,
): Promise<number> {
    const state = new RunState();
    const concurrency = Math.max(1, Math.min(input.concurrency, 8));
    const maxPages = Math.max(1, Math.min(input.maxPagesPerTask, 50));
    const resolver = new TradeResolver(client, ctx.log);
    const options: EnrichmentOptions = { input, client, ctx, state, reviewFirstPage: new Map() };

    let saved = 0;

    for (const task of input.searchTasks) {
        if (!ctx.state.canContinue() || !(await state.canContinue(input.maxItems))) break;

        // Resolve the typed trade to the trade the directory actually publishes.
        const resolved = await resolver.resolve(task.category);
        task.categorySlug = resolved.slug;
        task.categoryLabel = resolved.label;
        if (resolved.matched) {
            ctx.log.info(LogMessages.categoryResolved(task.category, resolved.label));
        } else {
            ctx.log.info(LogMessages.categoryFallback(task.category));
        }

        ctx.log.info(LogMessages.taskStart(resolved.label, task.locationDisplay, task.maxResults));

        const meta = { category: resolved.slug, categoryLabel: resolved.label, location: task.locationDisplay };
        const seen = new Set<string>();
        let pending: ProRecord[] = [];
        let accepted = 0;

        const takePros = (pros: ProRecord[]): number => {
            let fresh = 0;
            for (const pro of pros) {
                if (accepted >= task.maxResults) break;
                // Directory ids can repeat across markets, so the profile link is
                // the only reliable identity for a business.
                const key = pro.profileUrl;
                if (seen.has(key)) continue;
                seen.add(key);
                pending.push(pro);
                accepted += 1;
                fresh += 1;
            }
            return fresh;
        };

        const limiter = makeLimiter(concurrency);
        const inflight = new Set<Promise<void>>();
        let pipelineOk = true;

        /** Enrich one accepted row, push it, then read its reviews — all off the shared pool. */
        const scheduleRow = (row: ProRecord): void => {
            const tracked = limiter(async () => {
                if (!pipelineOk || !ctx.state.canContinue() || !(await state.canContinue(input.maxItems))) return;

                const withTask: ProRecord = {
                    ...row,
                    searchTaskIndex: task.taskIndex,
                    searchTaskLabel: task.label,
                };
                let enriched = withTask;
                try {
                    enriched = await enrichRow(withTask, options, input.enableProfileDetails, input.enableLeadDetails);
                } catch {
                    // Best effort — the search card row is still exported below.
                }

                if (!pipelineOk || !ctx.state.canContinue() || !(await state.canContinue(input.maxItems))) return;

                const key = enriched.profileUrl;
                const slot = await state.claimSlot(input.maxItems, key);
                if (slot === 'stop') {
                    pipelineOk = false;
                    return;
                }
                if (slot === 'skip') return;

                const ok = await ctx.pushData(enriched as unknown as DatasetRecord, key);
                if (!ok) {
                    await state.releaseSlot(key);
                    ctx.state.stop();
                    pipelineOk = false;
                    return;
                }
                saved += 1;

                if (input.enableReviews) {
                    await collectReviews(enriched, options);
                }
            })
                .catch(() => {
                    // A single business must never end the run.
                })
                .then(() => {
                    inflight.delete(tracked);
                });
            inflight.add(tracked);
        };

        /** Keep a bounded backlog so a long market never buffers the whole list in memory. */
        const drainTo = async (backlog: number): Promise<void> => {
            while (inflight.size > backlog) await Promise.race(inflight);
        };

        for (let page = 1; page <= maxPages; page += 1) {
            if (!ctx.state.canContinue() || !(await state.canContinue(input.maxItems))) break;
            if (accepted >= task.maxResults) break;

            const url = tradePageUrl(
                { citySlug: task.citySlug, stateAbbr: task.stateAbbr, display: task.locationDisplay },
                resolved.slug,
                page,
            );

            let found: ProRecord[] = [];
            try {
                const outcome = await client.fetchPage(url);
                if (outcome.missing) {
                    if (page === 1) {
                        ctx.log.warning(LogMessages.taskNoSection(resolved.label, task.locationDisplay));
                    }
                    break;
                }
                if (!outcome.ok) {
                    ctx.log.warning('This part of the run is temporarily unavailable — the source is limiting it.');
                    break;
                }
                found = parseTradePage(outcome.body, meta);
                if (!found.length && page === 1 && countProfileLinks(outcome.body) === 0) {
                    ctx.log.warning(LogMessages.taskSplitMetro(task.locationDisplay));
                    break;
                }
            } catch {
                ctx.log.warning('This part of the run is temporarily unavailable — the source is limiting it.');
                break;
            }

            const fresh = takePros(found);
            ctx.log.info(LogMessages.taskPage(page, found.length, fresh, accepted));

            // Feed the pipeline immediately; the next page only waits when the
            // backlog grows past what the workers can keep up with.
            while (pending.length) scheduleRow(pending.shift() as ProRecord);
            await drainTo(concurrency * 2);

            if (!fresh) {
                ctx.log.info(LogMessages.taskNoMore(page));
                break;
            }
        }

        // Every scheduled row finishes before this task is reported complete.
        await Promise.all(inflight);

        if (accepted === 0) {
            ctx.log.warning(LogMessages.taskEmpty(resolved.label, task.locationDisplay));
        }
    }

    return saved;
}

export type { ReviewRecord };
