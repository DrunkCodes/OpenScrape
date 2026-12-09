/**
 * Validate input, apply the free-tier gate, run the collection, and aggregate a
 * run summary. Shared by the platform entry point and the local dev entry point.
 */

import { fetchEntityDetails } from './features/placeDetails.js';
import { resolvePlaceByUrl } from './features/scrapeByUrl.js';
import { searchTask, taskCenter } from './features/search.js';
import { normalizeInput } from './normalizeInput.js';
import { toPlaceRecord, toPlaceRecordFromUrl } from './normalizers/place.js';
import type {
    ActorInput,
    NormalizedInput,
    NormalizedSearchTask,
    PlaceRecord,
    RunContext,
    RunLogger,
    RunSummary,
    RunSummaryPaywall,
} from './types.js';
import { LogMessages, toSafeErrorMessage } from './utils/actorLog.js';
import { mapWithConcurrency, Semaphore } from './utils/concurrency.js';
import { distanceMeters, hasCoordinates } from './utils/geo.js';
import { crawlSiteForContacts } from './utils/enrich.js';
import { applyFreeTier, describePaywall, type AppliedPaywall } from './utils/paywall.js';
import { sendWebhook } from './utils/webhook.js';
import type { MapquestClient } from './utils/mapquestClient.js';

/** Max website pages fetched per business when contact discovery is enabled. */
const EMAIL_CRAWL_PAGES = 4;
/** Parallel website fetches during contact discovery. */
const EMAIL_CRAWL_CONCURRENCY = 5;
/**
 * Hard wall-clock budget for one business's contact discovery. A slow or
 * hanging website must never hold an enrichment worker slot for long — the
 * crawl is best-effort, so an over-deadline crawl simply returns nothing while
 * the record is still exported.
 */
const EMAIL_CRAWL_DEADLINE_MS = 12_000;

/** Search tasks run in parallel (each task is an independent keyword+location pair). */
const SEARCH_TASK_CONCURRENCY = 4;

/** Outer push callback: return `false` when the PPE budget is exhausted after a write. */
export type PushDataFn = (record: PlaceRecord) => Promise<boolean | void>;


interface Counters {
    recordCount: number;
    scrapeUrlsResolved: number;
    radiusTasks: number;
    distanceFilteredCount: number;
    filteredOutCount: number;
    duplicateCount: number;
    detailsFetched: number;
    detailsFailed: number;
    emailsFound: number;
    pagesFetched: number;
    webhooksDelivered: number;
    webhooksFailed: number;
}

/** Push one record to the user's webhook (when configured) and count the outcome. */
async function deliverWebhook(
    record: PlaceRecord,
    input: NormalizedInput,
    counters: Counters,
): Promise<void> {
    if (!input.webhookUrl) return;
    const delivered = await sendWebhook(record, input.webhookUrl, input.webhookFormat);
    if (delivered) counters.webhooksDelivered += 1;
    else counters.webhooksFailed += 1;
}

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.searchTaskCount > 0) features.push('search');
    if (input.nearbyTaskCount > 0) features.push('nearby');
    if (input.scrapeUrls.length > 0) features.push('scrape_by_url');
    return features;
}

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

export function validateInput(input: NormalizedInput): void {
    if (!input.searchTasks.length && !input.scrapeUrls.length) {
        if (input.rejectedUrlCount > 0) {
            throw new Error(
'None of the supplied scrapeUrls is a usable MapQuest business link. Paste links from MapQuest — the mapquestUrl value in your dataset, or the address bar of a business page.',
            );
        }
        throw new Error('Nothing to scrape. Add at least one keyword + location pair, enable Nearby Discovery and set a location, or paste MapQuest business URLs.'
        );
    }

    const radiusWithoutCentre = input.searchTasks.find(
        (task) =>
            task.radiusMeters !== null && (task.latitude === null || task.longitude === null),
    );
    if (radiusWithoutCentre) {
        throw new Error(
            `Task "${radiusWithoutCentre.label}" sets radiusMeters but is missing latitude/longitude. ` +
'Provide both coordinates for the centre of the circle (you can copy them from any map tool), or remove radiusMeters.'
        );
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export function toSummaryPaywall(paywall: AppliedPaywall): RunSummaryPaywall {
    return {
        detected: paywall.detected,
        isPaying: paywall.isPaying,
        pricingTier: paywall.pricingTier,
        mode: paywall.mode,
        limited: paywall.limited,
        blocked: paywall.blocked,
        freeTierMaxItems: paywall.freeTierMaxItems,
        freeTierMaxPlacesPerTask: paywall.freeTierMaxPlacesPerTask,
    };
}

function passesFilters(record: PlaceRecord, input: NormalizedInput): boolean {
    if (input.requirePhone && !record.phone) return false;
    if (input.minRating !== null && (record.rating === null || record.rating < input.minRating)) {
        return false;
    }
    if (input.categoryFilter && !record.category.toLowerCase().includes(input.categoryFilter)) {
        return false;
    }
    return true;
}

/** Best-effort website contact discovery — never fatal, never slow. */
async function enrichContacts(
    record: PlaceRecord,
    client: MapquestClient,
    input: NormalizedInput,
    counters: Counters,
): Promise<void> {
    if (!input.fetchEmails || !record.website) return;

    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
        const contacts = await Promise.race([
            crawlSiteForContacts((url) => client.fetchWebsiteHtml(url), record.website, {
                maxCandidates: EMAIL_CRAWL_PAGES,
                concurrency: EMAIL_CRAWL_CONCURRENCY,
            }),
            new Promise<null>((resolve) => {
                deadline = setTimeout(() => resolve(null), EMAIL_CRAWL_DEADLINE_MS);
            }),
        ]);
        if (contacts) {
            if (contacts.emails.length) record.emails = contacts.emails;
            if (contacts.socials.length) record.socials = contacts.socials;
            counters.emailsFound += contacts.emails.length;
        }
    } catch {
        // Contact discovery failure is non-fatal.
    } finally {
        if (deadline) clearTimeout(deadline);
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: MapquestClient,
    pushData: PushDataFn,
    log: RunLogger,
): Promise<RunSummary> {
    const startedAt = new Date();
    const input = normalizeInput(rawInput);
    validateInput(input);

    const features = getEnabledFeatures(input);
    log.info(`Enabled features: ${features.join(', ')}`);
    if (input.searchTasks.length) {
        log.info(
            `${input.searchTasks.length} task(s) — up to ${input.placesPerQuery} business(es) each, ` +
                `${input.maxItems} business(es) in total.`,
        );
    }
    if (input.webhookUrl) {
        log.info(
            `Webhook enabled (${input.webhookFormat}) — records are saved to the dataset and pushed to your URL in real time.`,
        );
    }

    // ── Apify Store free-tier gate ───────────────────────────────────────────
    // Applied right after input validation: before any collection work and
    // before any per-result charging, so gated runs cost nothing.
    const paywall = applyFreeTier(input.maxItems, input.placesPerQuery);
    if (paywall.detected && !paywall.isPaying) {
        // Free plan: always nudge to upgrade, whether capped or blocked.
        log.warning(describePaywall(paywall));
        if (paywall.blocked) {
            log.warning(
'Upgrade your Apify plan to export MapQuest business data. This is a plan restriction, not an error.'
            );
        }
    } else if (paywall.detected) {
        log.info(describePaywall(paywall));
    }

    const counters: Counters = {
        recordCount: 0,
        scrapeUrlsResolved: 0,
        radiusTasks: 0,
        distanceFilteredCount: 0,
        filteredOutCount: 0,
        duplicateCount: 0,
        detailsFetched: 0,
        detailsFailed: 0,
        emailsFound: 0,
        pagesFetched: 0,
        webhooksDelivered: 0,
        webhooksFailed: 0,
    };

    const finish = (extra: { errors: string[]; spendingLimitReached: boolean }): RunSummary => {
        const finishedAt = new Date();
        return {
            features,
            searchTasks: input.searchTaskCount,
            nearbyTasks: input.nearbyTaskCount,
            scrapeUrls: input.scrapeUrls.length,
            ...counters,
            ...extra,
            paywall: toSummaryPaywall(paywall),
            startedAt: startedAt.toISOString(),
            finishedAt: finishedAt.toISOString(),
            durationMs: finishedAt.getTime() - startedAt.getTime(),
        };
    };

    // Blocked non-paying user: finish cleanly with no results.
    if (paywall.blocked) {
        return finish({ errors: [], spendingLimitReached: false });
    }

    // Limited free sample: clamp the global cap and each task's target.
    if (paywall.limited) {
        input.maxItems = paywall.effectiveMaxItems;
        for (const task of input.searchTasks) {
            task.placesPerQuery = Math.min(task.placesPerQuery, paywall.effectiveMaxPlacesPerTask);
        }
    }

    let spendingLimitReached = false;
    const ctx: RunContext = {
        pushData: async (record) => {
            if (spendingLimitReached) return false;
            const canContinue = await pushData(record);
            if (canContinue === false) {
                spendingLimitReached = true;
                log.info(LogMessages.spendingLimit);
            }
            return canContinue;
        },
        log,
    };

    const errors: string[] = [];
    const seen = new Set<string>();
    let stopped = false;

    // ── Direct links (scrape by URL) ──
    // Run first: an explicit list is the user's clearest intent for the budget.
    // Lead filters are not applied here — every link the user supplied is kept.
    if (input.scrapeUrls.length) {
        if (input.rejectedUrlCount > 0) {
            log.warning(LogMessages.urlsRejected(input.rejectedUrlCount));
        }
        log.info(`Resolving ${input.scrapeUrls.length} supplied business link(s)…`);

        // Two concurrent phases, emitting in input order at the end:
        // 1) resolve every link in parallel (one listing read per link),
        // 2) enrich exactly the records that will be exported, in parallel —
        //    links beyond the run's budget are never enriched, and a slow
        //    business website no longer delays the other links.
        type ResolvedOutcome = { kind: 'resolved'; record: PlaceRecord } | { kind: 'not_found' } | { kind: 'failed'; message: string };
        const resolvedOutcomes = await mapWithConcurrency(
            input.scrapeUrls,
            Math.min(input.maxConcurrency, 8),
            async (url, index): Promise<ResolvedOutcome> => {
                try {
                    const resolved = await resolvePlaceByUrl(url, client);
                    const record = resolved ? toPlaceRecordFromUrl(resolved, index) : null;
                    if (!record) return { kind: 'not_found' };
                    return { kind: 'resolved', record };
                } catch (error) {
                    // Sanitised: these strings end up in the log *and* in the run
                    // summary the user reads, so no internal detail may survive.
                    return { kind: 'failed', message: toSafeErrorMessage(error) };
                }
            },
        );

        // Walk outcomes in input order: dedupe and pick what will be exported.
        const planned: PlaceRecord[] = [];
        const outcomeForEmit: Array<
            | { kind: 'resolved'; record: PlaceRecord }
            | { kind: 'not_found' }
            | { kind: 'failed'; message: string }
            | { kind: 'duplicate' }
            | { kind: 'skipped' }
        > = [];
        for (let index = 0; index < resolvedOutcomes.length; index += 1) {
            const outcome = resolvedOutcomes[index];
            if (outcome.kind === 'not_found') {
                outcomeForEmit.push({ kind: 'not_found' });
                continue;
            }
            if (outcome.kind === 'failed') {
                outcomeForEmit.push({ kind: 'failed', message: outcome.message });
                continue;
            }
            const record = outcome.record;
            if (seen.has(record.placeId)) {
                outcomeForEmit.push({ kind: 'duplicate' });
                continue;
            }
            if (counters.recordCount + planned.length >= input.maxItems) {
                outcomeForEmit.push({ kind: 'skipped' });
                continue;
            }
            seen.add(record.placeId);
            planned.push(record);
            outcomeForEmit.push({ kind: 'resolved', record });
        }

        await mapWithConcurrency(planned, Math.min(input.maxConcurrency, 8), (record) =>
            enrichContacts(record, client, input, counters),
        );

        for (let index = 0; index < outcomeForEmit.length; index += 1) {
            if (stopped || spendingLimitReached) break;
            const entry = outcomeForEmit[index];
            const url = input.scrapeUrls[index];

            if (entry.kind === 'not_found') {
                errors.push(`${url}: no matching business found`);
                log.warning(LogMessages.urlResolveFailed(url));
                continue;
            }
            if (entry.kind === 'failed') {
                errors.push(`${url}: ${entry.message}`);
                log.error(LogMessages.urlFailed(entry.message));
                continue;
            }
            if (entry.kind === 'duplicate') {
                counters.duplicateCount += 1;
                continue;
            }
            if (entry.kind === 'skipped') continue;

            const canContinue = await ctx.pushData(entry.record);
            counters.recordCount += 1;
            counters.scrapeUrlsResolved += 1;

            await deliverWebhook(entry.record, input, counters);

            if (canContinue === false || spendingLimitReached) break;
            if (counters.recordCount >= input.maxItems) {
                log.info(`Reached the max items limit (${input.maxItems}) — stopping.`);
                stopped = true;
            }
        }
    }

    // ── Keyword search + nearby discovery ──
    // Tasks run in parallel: each fetches its pages and enriches its candidates
    // independently, sharing one enrichment semaphore so total concurrent work
    // (and proxy load) stays at `maxConcurrency`. The export budget is claimed
    // synchronously, so parallel tasks can never push past `maxItems`.
    if (input.searchTasks.length > 1) {
        log.info(`Running tasks in parallel — up to ${SEARCH_TASK_CONCURRENCY} at a time.`);
    }
    const enrichSlots = new Semaphore(input.maxConcurrency);

    const runOneTask = async (task: NormalizedSearchTask): Promise<void> => {
        if (stopped || spendingLimitReached) return;

        // Radius targeting: the circle is enforced here, by distance, because a
        // map centre does not scope the source's results — the location text does.
        // A task with coordinates but no radius still reports distances, so rows
        // can be sorted by proximity.
        const centre = taskCenter(task);
        const hasCentre = task.latitude !== null && task.longitude !== null;
        const radiusMeters = task.radiusMeters;
        if (radiusMeters !== null) {
            counters.radiusTasks += 1;
            log.info(
                LogMessages.taskStartWithin(task.label, task.taskIndex + 1, input.searchTasks.length, radiusMeters),
            );
        } else {
            log.info(LogMessages.taskStart(task.label, task.taskIndex + 1, input.searchTasks.length));
        }

        let emittedForTask = 0;
        try {
            const result = await searchTask(task, client, {
                maxPagesPerQuery: input.maxPagesPerQuery,
            });
            counters.pagesFetched += result.pagesFetched;
            counters.duplicateCount += result.duplicatesSkipped;

            // Results arrive a page at a time, so trim to this task's target before
            // enriching — never fetch extra detail work we will not export.
            const candidates = result.entities
                .slice(0, task.placesPerQuery)
                .map((entity, index) => {
                    const record = toPlaceRecord(task, entity, index + 1);
                    if (record && hasCentre && hasCoordinates(record)) {
                        record.distanceMeters = distanceMeters(centre, {
                            latitude: record.latitude as number,
                            longitude: record.longitude as number,
                        });
                    }
                    return record;
                })
                .filter((record): record is PlaceRecord => record !== null);

            const enriched = await mapWithConcurrency(
                candidates,
                input.maxConcurrency,
                async (record) =>
                    enrichSlots.run(async () => {
                        // Details and contact discovery are independent — run them
                        // concurrently so a slow business website no longer delays
                        // the detail enrichment for the same record.
                        const [details] = await Promise.all([
                            input.fetchPlaceDetails
                                ? fetchEntityDetails(client, record.mapquestUrl).catch(() => null)
                                : Promise.resolve(null),
                            enrichContacts(record, client, input, counters),
                        ]);

                        if (input.fetchPlaceDetails) {
                            if (details) {
                                // Enrich in place — the same row gains detail fields.
                                record.addressLine = details.addressLine ?? record.addressLine;
                                record.city = details.city ?? record.city;
                                record.state = details.state ?? record.state;
                                record.postalCode = details.postalCode ?? record.postalCode;
                                record.country = details.country ?? record.country;
                                record.openingHours = details.openingHours ?? record.openingHours;
                                record.phone = record.phone ?? details.phone;
                                record.website = record.website ?? details.website;
                                record.rating = record.rating ?? details.rating;
                                record.reviewCount = record.reviewCount ?? details.reviewCount;
                                record.detailsFetched = true;
                                counters.detailsFetched += 1;
                            } else {
                                counters.detailsFailed += 1;
                            }
                        }

                        return record;
                    }),
            );

            for (const record of enriched) {
                if (stopped || spendingLimitReached) break;
                if (
                    radiusMeters !== null &&
                    (record.distanceMeters === null || record.distanceMeters > radiusMeters)
                ) {
                    counters.distanceFilteredCount += 1;
                    continue;
                }
                if (!passesFilters(record, input)) {
                    counters.filteredOutCount += 1;
                    continue;
                }
                if (seen.has(record.placeId)) {
                    counters.duplicateCount += 1;
                    continue;
                }

                // Budget claim: checked and incremented with no await in between,
                // so two parallel tasks cannot both export past maxItems.
                if (counters.recordCount >= input.maxItems) {
                    log.info(`Reached the max items limit (${input.maxItems}) — stopping.`);
                    stopped = true;
                    break;
                }
                seen.add(record.placeId);
                counters.recordCount += 1;
                emittedForTask += 1;

                const canContinue = await ctx.pushData(record);
                await deliverWebhook(record, input, counters);

                if (canContinue === false || spendingLimitReached) {
                    stopped = true;
                    break;
                }
                if (emittedForTask >= task.placesPerQuery) break;
            }

            if (emittedForTask === 0) {
                log.info(LogMessages.taskEmpty(task.label));
            } else if (radiusMeters !== null) {
                log.info(
                    LogMessages.taskCompleteWithin(task.label, emittedForTask, task.placesPerQuery, radiusMeters),
                );
            } else {
                log.info(LogMessages.taskComplete(task.label, emittedForTask, task.placesPerQuery));
            }
        } catch (error) {
            const message = toSafeErrorMessage(error);
            errors.push(`${task.label}: ${message}`);
            log.error(LogMessages.taskFailed(task.label, message));
        }
    };

    await mapWithConcurrency(input.searchTasks, SEARCH_TASK_CONCURRENCY, runOneTask);

    if (counters.filteredOutCount > 0) log.info(LogMessages.filtered(counters.filteredOutCount));
    if (counters.distanceFilteredCount > 0) {
        log.info(LogMessages.outsideRadius(counters.distanceFilteredCount));
    }
    if (input.webhookUrl) {
        log.info(LogMessages.webhookSummary(counters.webhooksDelivered, counters.webhooksFailed));
    }

    if (counters.recordCount === 0 && !errors.length) {
        log.info(LogMessages.noRecords);
    }

    return finish({ errors, spendingLimitReached });
}
