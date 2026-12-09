import { executeSearchTask } from './features/search.js';
import { enrichPlaceProfile } from './features/placeDetails.js';
import { enrichReviews } from './features/reviews.js';
import { enrichLeadDetails } from './features/leadDetails.js';
import { resolveScrapeTarget } from './features/scrapeByUrl.js';
import { getEnabledFeatures, normalizeInput, validateInput } from './normalizeInput.js';
import type {
    ActorInput,
    NormalizedSearchTask,
    PaywallInfo,
    PlaceRecord,
    RunActorResult,
    RunContext,
    RunLogger,
} from './types.js';
import { LogMessages } from './utils/actorLog.js';
import { KEYWORD_CONCURRENCY, Semaphore, mapWithConcurrency } from './utils/concurrency.js';
import { distanceMeters, hasCoordinates } from './utils/geo.js';
import { applyFreeTier, FREE_TIER_MAX_ITEMS, type AppliedPaywall } from './utils/paywall.js';
import { RunState } from './utils/runState.js';
import { safeErrorMessage } from './utils/safeLog.js';
import { sendWebhook } from './utils/webhook.js';
import type { FoursquareDataSource } from './utils/foursquareClient.js';

export type PushDataFn = (record: PlaceRecord) => Promise<boolean>;

interface Counters {
    duplicateCount: number;
    scrapeUrlsResolved: number;
    detailsFetched: number;
    detailsFailed: number;
    reviewsAdded: number;
    websitesChecked: number;
    emailsFound: number;
    webhooksDelivered: number;
    webhooksFailed: number;
}

const PREMIUM_UNAVAILABLE_NOTICE =
    'Full business hours, ratings and reviews are part of Foursquare premium developer data — this run continued with the profile fields available on the current access level.';

export function toPaywallInfo(paywall: AppliedPaywall): PaywallInfo {
    return {
        detected: paywall.detected,
        isPaying: paywall.isPaying,
        pricingTier: paywall.pricingTier,
        limited: paywall.limited,
        blocked: paywall.blocked,
        freeTierMaxItems: paywall.freeTierMaxItems,
    };
}

export async function runActor(
    rawInput: ActorInput,
    client: FoursquareDataSource,
    /** Streams one record; returns false when the user's spending limit is hit. */
    pushData: PushDataFn,
    log: RunLogger,
): Promise<RunActorResult> {
    const startedAt = new Date();
    const input = normalizeInput(rawInput);
    validateInput(input);

    const features = getEnabledFeatures(input);
    const state = new RunState();
    const errors: string[] = [];

    const counters: Counters = {
        duplicateCount: 0,
        scrapeUrlsResolved: 0,
        detailsFetched: 0,
        detailsFailed: 0,
        reviewsAdded: 0,
        websitesChecked: 0,
        emailsFound: 0,
        webhooksDelivered: 0,
        webhooksFailed: 0,
    };

    // ── Free-tier paywall: evaluated after validation, before any collection ──
    const paywallApplied = applyFreeTier(input.maxItems, input.placesPerQuery);
    const paywall = toPaywallInfo(paywallApplied);

    if (paywallApplied.detected) {
        if (paywallApplied.isPaying) {
            log.info(LogMessages.paywallPaying);
        } else if (paywallApplied.blocked) {
            log.warning(LogMessages.paywallBlocked);
        } else if (paywallApplied.limited) {
            log.warning(LogMessages.paywallLimited(paywallApplied.freeTierMaxItems ?? FREE_TIER_MAX_ITEMS));
        }
    }

    log.info(LogMessages.featuresEnabled(features));
    if (input.searchTasks.length) {
        log.info(
            LogMessages.taskPlan(
                input.searchTasks.length,
                input.searchTaskCount > 0 ? input.placesPerQuery : input.placesPerCategory,
                paywallApplied.effectiveMaxItems,
            ),
        );
        log.info(LogMessages.parallelMode(KEYWORD_CONCURRENCY));
    }
    if (input.webhookUrl) log.info(LogMessages.webhookOn(input.webhookFormat));

    const finish = async (): Promise<RunActorResult> => {
        const finishedAt = new Date();
        const totalPushed = await state.getTotalPushed();
        const spendingLimitReached = await state.getShouldStop();
        return {
            totalPushed,
            spendingLimitReached,
            paywall,
            features,
            searchTasks: input.searchTaskCount,
            nearbyTasks: input.nearbyTaskCount,
            scrapeUrls: input.scrapeUrls.length,
            scrapeUrlsResolved: counters.scrapeUrlsResolved,
            detailsFetched: counters.detailsFetched,
            detailsFailed: counters.detailsFailed,
            reviewsAdded: counters.reviewsAdded,
            websitesChecked: counters.websitesChecked,
            emailsFound: counters.emailsFound,
            duplicateCount: counters.duplicateCount,
            premiumFieldsAvailable: client.premiumFieldsStatus(),
            errors,
            startedAt: startedAt.toISOString(),
            finishedAt: finishedAt.toISOString(),
            durationMs: finishedAt.getTime() - startedAt.getTime(),
        };
    };

    // Blocked free user (FREE_TIER_MODE=block): stop before any collection work.
    if (paywallApplied.blocked) {
        return finish();
    }

    // Apply the (possibly capped) limits to the work plan.
    const maxItems = paywallApplied.effectiveMaxItems;
    if (paywallApplied.limited) {
        for (const task of input.searchTasks) {
            task.placesPerQuery = Math.min(task.placesPerQuery, paywallApplied.effectiveMaxPlacesPerTask);
        }
    }

    const ctx: RunContext = {
        pushData: async (record, dedupeKey) => {
            const slot = await state.claimSlot(maxItems, dedupeKey);
            if (slot === 'stop') return false;
            if (slot === 'skip') {
                counters.duplicateCount += 1;
                return true;
            }

            const shouldContinue = await pushData(record);

            if (input.webhookUrl) {
                // Fire-and-forget: webhook latency never blocks collection.
                void (async () => {
                    const delivered = await sendWebhook(
                        record,
                        input.webhookUrl,
                        input.webhookFormat,
                        log.warning,
                    );
                    if (delivered) counters.webhooksDelivered += 1;
                    else counters.webhooksFailed += 1;
                })();
            }

            if (!shouldContinue) {
                await state.requestStop();
                log.info(LogMessages.spendingLimitReached);
                return false;
            }

            return state.canContinue(maxItems);
        },
        log,
    };

    // Confirm access before any collection, so a configuration problem is
    // reported clearly instead of producing an empty run.
    await client.warmUp();
    log.info(LogMessages.sessionReady);

    const details = new Semaphore(4);

    /** In-place enrichment for one place — the row is always kept. */
    const enrichInPlace = async (record: PlaceRecord): Promise<void> => {
        if (input.fetchPlaceDetails) {
            const result = await details.run(() => enrichPlaceProfile(record, client));
            if (result.ok) {
                counters.detailsFetched += 1;
            } else {
                counters.detailsFailed += 1;
                log.warning(LogMessages.detailsFailed(record.name));
            }
        }

        if (input.enableReviews) {
            const added = await enrichReviews(record, client, input.reviewsMaxPerPlace);
            counters.reviewsAdded += added;
            if (added === 0) log.info(LogMessages.reviewsFailed(record.name));
        }

        if (input.enableLeadDetails && record.website) {
            const lead = await enrichLeadDetails(record, client);
            counters.emailsFound += lead.emailsFound;
            counters.websitesChecked += lead.websitesChecked;
        }
    };

    // ── Feature 1: place links ──
    if (input.scrapeUrls.length && (await state.canContinue(maxItems))) {
        if (input.rejectedUrlCount > 0) log.warning(LogMessages.scrapeRejected(input.rejectedUrlCount));
        log.info(LogMessages.scrapeStart(input.scrapeUrls.length));

        for (const placeId of input.scrapeUrls) {
            if (!(await state.canContinue(maxItems))) break;
            try {
                const record = await resolveScrapeTarget(placeId, client);
                if (!record) {
                    errors.push(LogMessages.scrapeMissing(placeId));
                    log.warning(LogMessages.scrapeMissing(placeId));
                    continue;
                }

                if (input.enableReviews) {
                    const added = await enrichReviews(record, client, input.reviewsMaxPerPlace);
                    counters.reviewsAdded += added;
                }
                if (input.enableLeadDetails && record.website) {
                    const lead = await enrichLeadDetails(record, client);
                    counters.emailsFound += lead.emailsFound;
                    counters.websitesChecked += lead.websitesChecked;
                }

                counters.scrapeUrlsResolved += 1;
                const canContinue = await ctx.pushData(record, record.placeId);
                if (!canContinue) break;
            } catch (error) {
                const message = safeErrorMessage(error);
                errors.push(`${placeId}: ${message}`);
                log.error(LogMessages.scrapeFailed(placeId));
            }
        }
        log.info(LogMessages.scrapeDone(counters.scrapeUrlsResolved));
    }

    // ── Feature 2: keyword search & nearby discovery ──
    const runOneTask = async (task: NormalizedSearchTask): Promise<void> => {
        if (!(await state.canContinue(maxItems))) return;

        const isNearby = task.featureType === 'nearby';
        log.info(
            isNearby
                ? LogMessages.nearbyStart(task.label, task.taskIndex + 1, input.searchTasks.length)
                : LogMessages.searchStart(task.label, task.taskIndex + 1, input.searchTasks.length),
        );

        let emitted = 0;
        try {
            const places = await executeSearchTask(task, client, input);

            for (const place of places) {
                if (!(await state.canContinue(maxItems))) break;

                // Distance from the search centre when the source did not report one.
                if (
                    task.latitude !== null &&
                    task.longitude !== null &&
                    hasCoordinates(place) &&
                    (place.distanceMeters === null || place.distanceMeters === undefined)
                ) {
                    place.distanceMeters = distanceMeters(
                        { latitude: task.latitude, longitude: task.longitude },
                        { latitude: place.latitude, longitude: place.longitude },
                    );
                }

                await enrichInPlace(place);

                const canContinue = await ctx.pushData(place, place.placeId);
                if (!canContinue) break;
                emitted += 1;
                if (emitted >= task.placesPerQuery) break;
            }

            if (emitted === 0) {
                log.info(LogMessages.searchEmpty(task.label));
            } else if (isNearby) {
                log.info(LogMessages.nearbyDone(task.label, emitted));
            } else {
                log.info(LogMessages.searchDone(task.label, emitted));
            }
        } catch (error) {
            const message = safeErrorMessage(error);
            errors.push(`${task.label}: ${message}`);
            log.error(LogMessages.searchFailed(task.label, message));
        }
    };

    if (input.searchTasks.length && (await state.canContinue(maxItems))) {
        await mapWithConcurrency(input.searchTasks, KEYWORD_CONCURRENCY, runOneTask);
    }

    if (input.fetchPlaceDetails && counters.detailsFetched > 0) {
        log.info(LogMessages.detailsDone(counters.detailsFetched));
    }
    if (client.premiumFieldsStatus() === false) {
        log.warning(LogMessages.detailsPremiumUnavailable(PREMIUM_UNAVAILABLE_NOTICE));
    }
    if (input.enableReviews && counters.reviewsAdded > 0) {
        log.info(LogMessages.reviewsDone(counters.reviewsAdded));
    }
    if (input.enableLeadDetails) {
        log.info(LogMessages.leadDetailsDone(counters.websitesChecked));
    }
    if (input.webhookUrl) {
        log.info(LogMessages.webhookSummary(counters.webhooksDelivered, counters.webhooksFailed));
    }

    const result = await finish();
    if (result.totalPushed === 0 && !result.errors.length) log.info(LogMessages.noRecords);
    log.info(LogMessages.runComplete(result.totalPushed));
    return result;
}

export { normalizeInput, validateInput, getEnabledFeatures };
