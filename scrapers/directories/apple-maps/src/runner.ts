import { executeSearchTask } from './features/search.js';
import { resolveScrapeUrl } from './features/scrapeByUrl.js';
import { enrichPlaceDetails } from './features/placeDetails.js';
import { normalizeInput } from './normalizeInput.js';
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
import { crawlSiteForContacts } from './utils/emailHunt.js';
import { applyFreeTier, describePaywall, type AppliedPaywall } from './utils/paywall.js';
import { sendWebhook } from './utils/webhook.js';
import type { AppleMapsClient } from './utils/appleMapsClient.js';

const EMAIL_CRAWL_PAGES = 4;
const EMAIL_CRAWL_CONCURRENCY = 4;
const EMAIL_CRAWL_DEADLINE_MS = 10_000;
const SEARCH_TASK_CONCURRENCY = 3;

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

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.searchTaskCount > 0) features.push('search');
    if (input.nearbyTaskCount > 0) features.push('nearby');
    if (input.scrapeUrls.length > 0) features.push('scrape_by_url');
    if (input.enableLeadDetails) features.push('lead_details');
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
                'None of the supplied scrapeUrls is a usable Apple Maps link. Paste links from maps.apple.com (e.g. https://maps.apple.com/place?place-id=...).',
            );
        }
        throw new Error(
            'Nothing to scrape. Provide at least one keyword + location task, enable Nearby Discovery, or paste Apple Maps place URLs.',
        );
    }

    const radiusWithoutCoords = input.searchTasks.find(
        (task) => task.radiusMeters !== null && (task.latitude === null || task.longitude === null),
    );
    if (radiusWithoutCoords) {
        throw new Error(
            `Task "${radiusWithoutCoords.label}" sets radiusMeters but is missing center coordinates. ` +
                'Provide latitude and longitude, or remove radiusMeters.',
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

function applyPlaceTags(place: PlaceRecord): void {
    place.hasPhone = Boolean(place.phone && place.phone.trim() !== '');
    place.hasWebsite = Boolean(place.website && place.website.trim() !== '');
    place.hasEmail = Boolean(Array.isArray(place.emails) && place.emails.length > 0);
    place.hasHours = Boolean(Array.isArray(place.hours) && place.hours.length > 0);
    place.leadDetailsEnriched = place.hasPhone || place.hasWebsite || place.hasEmail;
}

async function enrichContacts(
    record: PlaceRecord,
    client: AppleMapsClient,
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
        /* contact discovery error non-fatal */
    } finally {
        if (deadline) clearTimeout(deadline);
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: AppleMapsClient,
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
            `${input.searchTasks.length} task(s) — up to ${input.placesPerQuery} place(s) each, ` +
                `${input.maxItems} place(s) max in total.`,
        );
    }
    if (input.webhookUrl) {
        log.info(
            `Webhook enabled (${input.webhookFormat}) — records will be streamed in real time.`,
        );
    }

    // ── Free-tier paywall gate ──
    const paywall = applyFreeTier(input.maxItems, input.placesPerQuery);
    if (paywall.detected && !paywall.isPaying) {
        log.warning(describePaywall(paywall));
        if (paywall.blocked) {
            log.warning(
                'Upgrade your Apify plan to access live Apple Maps data. This is a plan restriction, not an error.',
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

    if (paywall.blocked) {
        return finish({ errors: [], spendingLimitReached: false });
    }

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

    // ── Feature 1: Scrape by URL ──
    if (input.scrapeUrls.length) {
        if (input.rejectedUrlCount > 0) {
            log.warning(LogMessages.urlsRejected(input.rejectedUrlCount));
        }
        log.info(`Resolving ${input.scrapeUrls.length} Apple Maps place URL(s)…`);

        for (const url of input.scrapeUrls) {
            if (stopped || spendingLimitReached) break;
            try {
                const record = await resolveScrapeUrl(url, client);
                if (!record) {
                    errors.push(`${url}: no matching place found`);
                    log.warning(LogMessages.urlResolveFailed(url));
                    continue;
                }

                if (seen.has(record.placeId)) {
                    counters.duplicateCount += 1;
                    continue;
                }

                if (counters.recordCount >= input.maxItems) {
                    log.info(`Reached max items limit (${input.maxItems}) — stopping.`);
                    stopped = true;
                    break;
                }

                record.detailsFetched = true;
                if (input.fetchEmails && record.website) {
                    await enrichContacts(record, client, input, counters);
                }

                applyPlaceTags(record);

                seen.add(record.placeId);
                counters.recordCount += 1;
                counters.scrapeUrlsResolved += 1;

                const canContinue = await ctx.pushData(record);
                if (input.webhookUrl) {
                    const delivered = await sendWebhook(record, input.webhookUrl, input.webhookFormat);
                    if (delivered) counters.webhooksDelivered += 1;
                    else counters.webhooksFailed += 1;
                }

                if (canContinue === false || spendingLimitReached) break;
            } catch (err) {
                const msg = toSafeErrorMessage(err);
                errors.push(`${url}: ${msg}`);
                log.error(LogMessages.urlFailed(msg));
            }
        }
    }

    // ── Feature 2: Keyword search & nearby discovery ──
    const enrichSlots = new Semaphore(input.maxConcurrency);

    const runOneTask = async (task: NormalizedSearchTask): Promise<void> => {
        if (stopped || spendingLimitReached) return;

        const hasCenter = task.latitude !== null && task.longitude !== null;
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
            const places = await executeSearchTask(task, client, input.language);
            counters.pagesFetched += 1;

            const candidates = places.slice(0, task.placesPerQuery);

            for (const place of candidates) {
                if (stopped || spendingLimitReached) break;

                if (hasCenter && hasCoordinates(place) && task.latitude !== null && task.longitude !== null) {
                    place.distanceMeters = distanceMeters(
                        { latitude: task.latitude, longitude: task.longitude },
                        { latitude: place.latitude, longitude: place.longitude },
                    );
                }

                if (radiusMeters !== null && (place.distanceMeters === null || place.distanceMeters === undefined || place.distanceMeters > radiusMeters)) {
                    counters.distanceFilteredCount += 1;
                    continue;
                }

                if (seen.has(place.placeId)) {
                    counters.duplicateCount += 1;
                    continue;
                }

                if (counters.recordCount >= input.maxItems) {
                    log.info(`Reached max items limit (${input.maxItems}) — stopping.`);
                    stopped = true;
                    break;
                }

                // Enrichment in place — every discovered place is kept!
                place.detailsFetched = false;
                await enrichSlots.run(async () => {
                    if (input.fetchPlaceDetails) {
                        try {
                            const enriched = await enrichPlaceDetails(place, client);
                            Object.assign(place, enriched);
                            place.detailsFetched = true;
                            counters.detailsFetched += 1;
                        } catch {
                            counters.detailsFailed += 1;
                        }
                    }

                    if (input.fetchEmails && place.website) {
                        await enrichContacts(place, client, input, counters);
                    }
                });

                applyPlaceTags(place);

                seen.add(place.placeId);
                counters.recordCount += 1;
                emittedForTask += 1;

                const canContinue = await ctx.pushData(place);
                if (input.webhookUrl) {
                    const delivered = await sendWebhook(place, input.webhookUrl, input.webhookFormat);
                    if (delivered) counters.webhooksDelivered += 1;
                    else counters.webhooksFailed += 1;
                }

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
        } catch (err) {
            const msg = toSafeErrorMessage(err);
            errors.push(`${task.label}: ${msg}`);
            log.error(LogMessages.taskFailed(task.label, msg));
        }
    };

    await mapWithConcurrency(input.searchTasks, SEARCH_TASK_CONCURRENCY, runOneTask);

    if (counters.distanceFilteredCount > 0) log.info(LogMessages.outsideRadius(counters.distanceFilteredCount));
    if (input.webhookUrl) {
        log.info(LogMessages.webhookSummary(counters.webhooksDelivered, counters.webhooksFailed));
    }
    if (counters.recordCount === 0 && !errors.length) {
        log.info(LogMessages.noRecords);
    }

    return finish({ errors, spendingLimitReached });
}
