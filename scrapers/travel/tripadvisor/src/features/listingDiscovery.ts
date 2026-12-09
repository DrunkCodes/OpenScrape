/** Listing discovery across markets (category + market). */
import type { TripadvisorClient } from '../clients/tripadvisorClient.js';
import {
    BASE_URL,
    ENRICH_CONCURRENCY,
    FETCH_PROFILES,
    LISTING_PAGE_SIZE,
    MARKET_CONCURRENCY,
    listingPath,
} from '../config/constants.js';
import { parseListingEntries, type ListingEntry } from '../parsers/listing.js';
import type { BusinessRecord, NormalizedInput, NormalizedListingTask, RunLogger } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency, mapWithConcurrencyStreaming } from '../utils/concurrency.js';
import { loadPlace, mergeRecords, recordFromListingItem } from '../utils/placeLoader.js';
import type { ScanState } from '../utils/scanState.js';

/** Attempts allowed when a market page yields nothing usable. */
const EMPTY_PAGE_ATTEMPTS = 3;
/** Pause between those attempts, so a busy moment can pass. */
const EMPTY_PAGE_PAUSE_MS = 1_200;

/** How often progress is reported while a market is being collected. */
const PROGRESS_INTERVAL_MS = 12_000;

/** Pause between second-chance attempts for businesses that failed in a burst. */
const RETRY_PASS_BASE_PAUSE_MS = 400;

/** What one business turned into. */
interface BuiltRecord {
    record: BusinessRecord;
    /** True when the full details were read; false when it fell back to basics. */
    enriched: boolean;
}

/**
 * Extra businesses we are willing to look at when some cannot be loaded, so a
 * market with a few dead entries still fills its target without spinning.
 */
function workBudgetFor(target: number): number {
    if (!Number.isFinite(target) || target <= 0) return Number.POSITIVE_INFINITY;
    return target + Math.max(2, Math.ceil(target * 0.5));
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Append (or replace) the listing page offset. */
function withOffset(url: string, offset: number): string {
    if (offset === 0) return url;
    if (/[oO][aA]\d+/.test(url)) return url.replace(/[oO][aA]\d+/, `oa${offset}`);
    const separator = url.includes('?') ? '&' : '';
    return `${url}${separator}oa=${offset}`;
}

function targetFor(input: NormalizedInput, task: NormalizedListingTask, state: ScanState): number {
    let target = state.remaining(input.maxItems);
    if (input.maxPerTask > 0) target = Math.min(target, input.maxPerTask);
    if (task.maxItems > 0) target = Math.min(target, task.maxItems);
    return target;
}

/** A market page either returned content or it did not. */
type PageOutcome = { ok: true; body: string } | { ok: false };

/**
 * Load one market page without ever throwing, so it can safely be fetched ahead
 * of time — the network stays busy while the current page's businesses are worked.
 */
function fetchPageQuietly(client: TripadvisorClient, pageUrl: string): Promise<PageOutcome> {
    return client
        .fetchHtml(pageUrl, FETCH_PROFILES.listingPage)
        .then(({ body }) => ({ ok: true, body }) as PageOutcome)
        .catch(() => ({ ok: false }) as PageOutcome);
}

/**
 * Load the businesses on a market page. A page that comes back without any
 * usable entry is treated as a moment to retry rather than an empty market.
 */
async function loadEntries(
    client: TripadvisorClient,
    pageUrl: string,
    task: NormalizedListingTask,
    log: RunLogger,
): Promise<ListingEntry[]> {
    for (let attempt = 1; attempt <= EMPTY_PAGE_ATTEMPTS; attempt += 1) {
        const outcome = await fetchPageQuietly(client, pageUrl);
        if (outcome.ok) {
            const entries = parseListingEntries(outcome.body, task.category);
            if (entries.length) return entries;
        }
        if (attempt < EMPTY_PAGE_ATTEMPTS) {
            log.info(LogMessages.retry);
            await sleep(EMPTY_PAGE_PAUSE_MS);
        }
    }
    return [];
}

/** Load one business, falling back to the lighter listing-level details. */
async function buildRecord(
    client: TripadvisorClient,
    entry: ListingEntry,
    task: NormalizedListingTask,
    enrich: boolean,
): Promise<BuiltRecord> {
    const record = recordFromListingItem(entry.item ?? entry.link, {
        category: task.category,
        marketLabel: task.label,
    });
    if (!enrich || !record.url) return { record, enriched: false };

    try {
        const detail = await loadPlace(client, record.url, {
            category: task.category,
            marketLabel: task.label,
        });
        return { record: mergeRecords(record, detail), enriched: true };
    } catch {
        return { record, enriched: false };
    }
}

/** Collect one market page by page, streaming every business as it is ready. */
async function collectMarket(
    input: NormalizedInput,
    task: NormalizedListingTask,
    baseUrl: string,
    client: TripadvisorClient,
    log: RunLogger,
    state: ScanState,
): Promise<number> {
    const target = targetFor(input, task, state);
    if (target <= 0) return 0;

    log.info(LogMessages.marketStart(task.label));
    const seen = new Set<string>();
    const workBudget = workBudgetFor(target);
    let attemptedForTask = 0;
    let pushedForTask = 0;
    /** Slot claims held by this market that have not become records yet. */
    let reservedForTask = 0;
    let lastProgressAt = Date.now();

    /** Give back one of this market's outstanding claims. */
    const consumeSlot = (): void => {
        if (reservedForTask > 0) reservedForTask -= 1;
    };

    /** Write a business out. The caller holds one claimed slot for it. */
    const emit = async (record: BusinessRecord): Promise<void> => {
        if (pushedForTask >= target) {
            state.release();
            consumeSlot();
            return;
        }
        await state.push(record);
        consumeSlot();
        pushedForTask += 1;

        const now = Date.now();
        if (now - lastProgressAt >= PROGRESS_INTERVAL_MS) {
            lastProgressAt = now;
            log.info(LogMessages.marketProgress(task.label, pushedForTask, target));
        }
    };

    /** The page after the one being processed, already on its way. */
    let upcoming: Promise<PageOutcome> | null = null;

    for (let page = 0; page < input.maxPagesPerTask; page += 1) {
        if (!state.canContinue(input.maxItems) || pushedForTask >= target || state.timeExpired) break;
        // Out of budget: no point fetching another page just to be refused.
        if (attemptedForTask >= workBudget) break;

        const pushedBeforePage = pushedForTask;
        const pageUrl = withOffset(baseUrl, page * LISTING_PAGE_SIZE);
        // The first page is fetched directly; later pages were already fetched
        // while the previous page's businesses were being worked.
        const outcome =
            page === 0 ? await fetchPageQuietly(client, pageUrl) : await (upcoming ?? fetchPageQuietly(client, pageUrl));

        // Fetch the following page now, so the network works while this page's
        // businesses are being collected.
        if (page + 1 < input.maxPagesPerTask) {
            upcoming = fetchPageQuietly(client, withOffset(baseUrl, (page + 1) * LISTING_PAGE_SIZE));
        } else {
            upcoming = null;
        }

        let elements: ListingEntry[] = [];
        if (outcome.ok) elements = parseListingEntries(outcome.body, task.category);
        // A page that arrives unusable or without entries gets its own retries.
        if (!elements.length) elements = await loadEntries(client, pageUrl, task, log);
        if (!elements.length) break;

        const candidates: ListingEntry[] = [];
        for (const entry of elements) {
            if (seen.has(entry.key)) continue;
            seen.add(entry.key);
            candidates.push(entry);
        }
        if (!candidates.length) break;

        /** Businesses that failed in this page's parallel pass. */
        const secondChance: ListingEntry[] = [];

        // Businesses are collected in parallel and each record is streamed to the
        // dataset the moment it is ready, so memory stays flat on long runs.
        const shouldStartAnother = (): boolean =>
            state.canContinue(input.maxItems) &&
            pushedForTask < target &&
            attemptedForTask < workBudget &&
            !state.timeExpired;

        await mapWithConcurrencyStreaming(
            candidates,
            ENRICH_CONCURRENCY,
            async (entry) => {
                // A market may only hold as many claims as it can still turn into
                // records — otherwise it starves the markets running alongside it.
                if (reservedForTask >= target - pushedForTask) return null;
                // Claim the slot up front so parallel work never overshoots the
                // run's overall limit.
                if (!state.reserve(input.maxItems)) return null;
                reservedForTask += 1;
                attemptedForTask += 1;
                return { entry, ...(await buildRecord(client, entry, task, input.enrichListings)) };
            },
            async (result) => {
                if (!result) return;
                // Extra work claimed beyond this market's target is given back.
                if (pushedForTask >= target) {
                    state.release();
                    consumeSlot();
                    return;
                }
                // A business that failed in a parallel burst gets one more try on
                // its own, so a moment of trouble does not thin out the results.
                if (input.enrichListings && !result.enriched && result.record.url) {
                    secondChance.push(result.entry);
                    return;
                }
                await emit(result.record);
            },
            shouldStartAnother,
        );

        log.info(LogMessages.marketProgress(task.label, pushedForTask, target));

        // Businesses that failed in the burst get one more try on their own, so
        // this market keeps filling before it moves to the next page. Whatever
        // cannot be retried gives its claim back — no slot is ever lost.
        const retryable = (): boolean =>
            state.canContinue(input.maxItems) && pushedForTask < target && !state.timeExpired;
        if (secondChance.length && retryable()) {
            log.info(LogMessages.retryingFailed(secondChance.length));
        }
        let pause = RETRY_PASS_BASE_PAUSE_MS;
        for (const entry of secondChance) {
            if (!retryable()) {
                state.release();
                consumeSlot();
                continue;
            }
            await sleep(pause);
            pause = Math.min(2_000, Math.round(pause * 1.6));
            const built = await buildRecord(client, entry, task, input.enrichListings);
            if (!built.enriched) log.warning(LogMessages.placeFailed);
            await emit(built.record);
        }

        if (state.timeExpired) break;
        // A page that produced nothing new is not worth paging past.
        if (pushedForTask === pushedBeforePage) break;
        if (elements.length < LISTING_PAGE_SIZE) break;
    }

    // The prefetched page is no longer needed — never let it surface as an
    // unhandled failure.
    upcoming?.catch(() => {});

    log.info(LogMessages.marketComplete(task.label, pushedForTask));
    return pushedForTask;
}

export interface ListingDiscoveryResult {
    collected: number;
    /** Markets that finished without a single record. */
    emptyMarkets: string[];
}

/** Collect several markets at once, up to `MARKET_CONCURRENCY` at a time. */
export async function runListingDiscovery(
    input: NormalizedInput,
    client: TripadvisorClient,
    log: RunLogger,
    state: ScanState,
): Promise<ListingDiscoveryResult> {
    const emptyMarkets: string[] = [];

    await mapWithConcurrency(input.listingTasks, MARKET_CONCURRENCY, async (task) => {
        if (!state.canContinue(input.maxItems) || state.timeExpired) return 0;

        let baseUrl = task.listingUrl;
        if (!baseUrl) {
            const geoId = task.geoId ?? (await client.resolveGeoId(task.location));
            if (!geoId) {
                log.warning(
                    `Could not resolve market "${task.location}" — use a numeric Tripadvisor geo ID or paste a listing URL.`,
                );
                emptyMarkets.push(task.label);
                return 0;
            }
            baseUrl = `${BASE_URL}${listingPath(task.category, geoId, 0)}`;
        }

        // A market counts as empty only when it collected nothing itself —
        // another market running alongside may have filled the run.
        const collected = await collectMarket(input, task, baseUrl, client, log, state);
        if (collected === 0 && state.canContinue(input.maxItems) && !state.timeExpired) {
            emptyMarkets.push(task.label);
            log.warning(LogMessages.marketEmpty(task.label));
        }
        return collected;
    });

    return { collected: state.pushed, emptyMarkets };
}
