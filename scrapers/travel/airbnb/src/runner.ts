/**
 * Run orchestration: validate input, apply free-tier gating, collect, stream
 * rows to the dataset, and aggregate a transparent run summary.
 *
 * The three collection sections are independent, so a single run can export
 * listing rows, host portfolios, and enriched links side by side. Markets that
 * appear in more than one section are collected once and shared.
 */

import type { CollectionClient } from './client.js';
import {
    attachListingDetails,
    collectFromUrls,
    collectMarket,
    detailLookupBudget,
    HOST_SECTION_CONCURRENCY,
    MARKET_LEVEL_CONCURRENCY,
} from './features/collect.js';
import { buildHostRecords } from './features/hosts.js';
import { enabledSections, normalizeInput, validateInput } from './normalizeInput.js';
import type {
    ActorInput,
    DatasetRecord,
    HostRecord,
    ListingRecord,
    NormalizedInput,
    RunContext,
    RunLogger,
    RunSummary,
} from './types.js';
import { dedupeListings, sortListings } from './utils/filters.js';
import { applyFreeTier } from './utils/paywall.js';
import { runPool } from './utils/pool.js';
import { LogMessages, safeErrorMessage } from './utils/safeLog.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { sendWebhook } from './utils/webhook.js';

/** Outer push callback: returns false when the run must stop writing. */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

/** Treat a `0` cap as unbounded. */
function capOrInfinity(value: number): number {
    return value > 0 ? value : Number.POSITIVE_INFINITY;
}

function emptySummary(input: NormalizedInput): RunSummary {
    const hostMarkets = input.collectHosts
        ? input.hostLocations.length
            ? input.hostLocations
            : input.locations
        : [];
    return {
        sections: enabledSections(input),
        markets: input.collectListings ? input.locations : null,
        hostMarkets: input.collectHosts ? hostMarkets : null,
        stayWindow: { checkIn: input.checkIn, checkOut: input.checkOut },
        listingsExported: 0,
        hostsExported: 0,
        duplicatesRemoved: 0,
        hostDetailsAttached: 0,
        marketsWithoutResults: [],
        spendingLimitReached: false,
        freeTierLimitReached: false,
        errors: [],
        paywall: {
            detected: false,
            isPaying: false,
            pricingTier: null,
            blocked: false,
            limited: false,
            mode: 'limit',
            freeTierMaxItems: null,
        },
    };
}

export async function runActor(
    rawInput: ActorInput,
    client: CollectionClient,
    pushData: PushDataFn,
    log: RunLogger,
): Promise<RunSummary> {
    const { input, notes } = normalizeInput(rawInput);
    validateInput(input);
    for (const note of notes) log.info(note);

    // ── Free-tier gate: right after validation, before any collection. ────────
    const paywall = applyFreeTier(input.caps);
    input.caps = paywall.effectiveCaps;

    const summary = emptySummary(input);
    summary.paywall = {
        detected: paywall.detected,
        isPaying: paywall.isPaying,
        pricingTier: paywall.pricingTier,
        blocked: paywall.blocked,
        limited: paywall.limited,
        mode: paywall.modeLabel,
        freeTierMaxItems: paywall.freeTierMaxItems,
    };

    if (paywall.detected) {
        const tier = paywall.pricingTier ? ` (tier: ${paywall.pricingTier})` : '';
        if (paywall.blocked) {
            log.warning(
                `This Actor requires a paid Apify plan${tier}. No data was exported — free accounts are not ` +
                    `allowed to run it. ${LogMessages.upgradeNudge}`,
            );
        } else if (paywall.limited) {
            log.info(
                `Free plan sample — results are capped at ${paywall.freeTierMaxItems} per run` +
                    `${tier}. ${LogMessages.upgradeNudge}`,
            );
        } else {
            log.info(`Paying user — full output${tier}.`);
        }
    } else {
        log.info('No platform pay-status detected (local or self-hosted run) — running without free-tier caps.');
    }

    // Block mode: finish cleanly with an empty dataset and a clear status message.
    if (paywall.blocked) return summary;

    if (input.webhookUrl) {
        log.info(
            `Webhook enabled (${input.webhookFormat}) — every row is saved to the dataset and also POSTed to your URL.`,
        );
    }

    let written = 0;
    let spendingLimitReached = false;
    let freeTierLimitReached = false;

    const ctx: RunContext = {
        log,
        canContinue: () => !spendingLimitReached && !freeTierLimitReached && written < input.caps.maxItems,
        pushData: async (record) => {
            if (spendingLimitReached) throw new SpendingLimitReachedError();
            if (written >= input.caps.maxItems) {
                if (paywall.limited) freeTierLimitReached = true;
                return;
            }

            const canContinueWriting = await pushData(record);
            written += 1;

            if (input.webhookUrl) {
                await sendWebhook(record, input.webhookUrl, input.webhookFormat, log.warning);
            }

            if (canContinueWriting === false) {
                spendingLimitReached = true;
                log.info('User spending limit reached — stopping further collection to avoid unpaid work.');
            } else if (written >= input.caps.maxItems && paywall.limited) {
                freeTierLimitReached = true;
                log.warning(LogMessages.upgradeNudge);
            }
        },
    };

    // Markets each section needs. A market shared by two sections is collected once.
    const listingMarkets = input.collectListings ? input.locations : [];
    const hostMarkets = input.collectHosts
        ? input.hostLocations.length
            ? input.hostLocations
            : input.locations
        : [];
    const allMarkets = [...new Set([...listingMarkets, ...hostMarkets])];

    try {
        // ── Export slots ─────────────────────────────────────────────────────
        // Every row is written to the dataset, so the run can stop *collecting*
        // the moment each section's slots are full instead of gathering more and
        // trimming afterwards. Unbounded caps stay unbounded.
        const overall = capOrInfinity(input.caps.maxItems);
        const boundedSlots = (cap: number): number =>
            Number.isFinite(overall) ? Math.min(cap, overall) : cap;
        const listingSlots = input.collectListings ? boundedSlots(capOrInfinity(input.caps.maxListings)) : 0;
        const hostSlots = input.collectHosts ? boundedSlots(capOrInfinity(input.caps.maxHosts)) : 0;
        const urlSlots = input.enrichListings ? boundedSlots(capOrInfinity(input.caps.maxListingsFromUrls)) : 0;

        const listingMarketSet = new Set(listingMarkets);
        const hostMarketSet = new Set(hostMarkets);

        // ── Section: enrich listing URLs ──────────────────────────────────
        // Supplied links share no state with market collection, so their lookups
        // start right away and run alongside the market pass — capped at the
        // section's export slots so surplus links are never looked up.
        const urlWork: Promise<ListingRecord[]> = input.enrichListings
            ? collectFromUrls(
                  input.listingUrls,
                  input,
                  client,
                  ctx,
                  Number.isFinite(urlSlots) ? urlSlots : undefined,
              ).then((rows) => rows.slice(0, capOrInfinity(input.caps.maxListingsFromUrls)))
            : Promise.resolve([] as ListingRecord[]);

        // ── Collect every needed market once ─────────────────────────────
        const emptyMarkets: string[] = [];
        const byMarket: ListingRecord[][] = allMarkets.map(() => []);
        const hostTarget = capOrInfinity(input.caps.maxHosts);
        let hostBudget = detailLookupBudget();
        const hostWaveTasks: Promise<void>[] = [];

        /**
         * How deep a market is swept. Markets used only by the listings section
         * can stop as soon as their share of the export slots is filled; markets
         * that also feed the host view keep the full sweep, because portfolio
         * rows depend on having enough inventory to group.
         */
        const targetForMarket = (market: string): number => {
            const fullSweep = capOrInfinity(input.caps.maxListingsPerMarket);
            if (hostMarketSet.has(market) || !Number.isFinite(listingSlots)) return fullSweep;
            const share = Math.ceil(listingSlots / Math.max(1, listingMarkets.length));
            return Math.max(1, Math.min(fullSweep, share));
        };

        /** Listing rows already available across every market the section reads. */
        const filledListingRows = (): number =>
            byMarket.reduce(
                (sum, rows, index) => sum + (listingMarketSet.has(allMarkets[index]) ? rows.length : 0),
                0,
            );

        /** Portfolios already built from the rows that have arrived. */
        const qualifiedHostCount = (): number =>
            buildHostRecords(
                byMarket.flat().filter((row) => hostMarkets.includes(row.searchLocation ?? '')),
            ).length;

        /**
         * Portfolios are only as good as the owner attribution behind them, so
         * attribution is attached in waves and stops as soon as enough hosts
         * qualify — a wide market never spends lookups it does not need. Each
         * market's waves start the moment its rows exist and run alongside the
         * remaining markets instead of after them.
         */
        const startHostWaves = (market: string, rows: ListingRecord[]): void => {
            const scoped = rows.filter((row) => !row.hostId);
            if (!scoped.length) return;

            const waveSize = Number.isFinite(hostTarget)
                ? Math.max(10, Math.ceil(hostTarget) * 2)
                : scoped.length;

            hostWaveTasks.push(
                (async () => {
                    for (let start = 0; start < scoped.length; start += waveSize) {
                        if (!ctx.canContinue() || hostBudget <= 0) break;
                        if (qualifiedHostCount() >= hostSlots) break;
                        const wave = scoped.slice(start, start + waveSize);
                        hostBudget -= wave.length;
                        await attachListingDetails(wave, market, input, client, ctx);
                    }
                })(),
            );
        };

        // Markets are independent, so a multi-market run works on several at once
        // and the results are stitched back together in the order they were asked
        // for. A market whose export slots are already filled by the others returns
        // immediately — it is never swept just to be trimmed away later.
        await runPool(allMarkets, MARKET_LEVEL_CONCURRENCY, async (market, index) => {
            if (!ctx.canContinue()) return;
            if (
                listingMarketSet.has(market) &&
                !hostMarketSet.has(market) &&
                Number.isFinite(listingSlots) &&
                filledListingRows() >= listingSlots
            ) {
                return;
            }
            try {
                const rows = await collectMarket(market, input, client, ctx, targetForMarket(market));
                if (!rows.length) {
                    emptyMarkets.push(market);
                    log.warning(LogMessages.marketEmpty(market));
                }
                byMarket[index] = rows;
                if (input.collectHosts && hostMarkets.includes(market)) startHostWaves(market, rows);
            } catch (error) {
                emptyMarkets.push(market);
                log.warning(`${LogMessages.marketEmpty(market)} ${safeErrorMessage(error)}`);
            }
        });

        // The host waves started above are still running — let them finish.
        await Promise.all(hostWaveTasks);

        const urlRows: ListingRecord[] = await urlWork;

        const collected: ListingRecord[] = byMarket.flat();

        const { unique, removed } = dedupeListings(collected);
        summary.duplicatesRemoved = removed;
        summary.marketsWithoutResults = emptyMarkets;

        // ── Section: listings for markets ─────────────────────────────────────
        const listingRows: ListingRecord[] = input.collectListings
            ? sortListings(unique.filter((row) => listingMarkets.includes(row.searchLocation ?? ''))).slice(
                  0,
                  capOrInfinity(input.caps.maxListings),
              )
            : [];

        // ── Section: host & portfolio view ────────────────────────────────────
        const hostRows: HostRecord[] = [];
        if (input.collectHosts) {
            const hostSource = unique.filter((row) => hostMarkets.includes(row.searchLocation ?? ''));
            hostRows.push(...buildHostRecords(hostSource).slice(0, hostTarget));
        }

        // Optional owner attribution on the exported listing rows. Markets are
        // disjoint, so their lookups run side by side.
        if (input.includeHostDetails && listingRows.length) {
            await runPool(listingMarkets, HOST_SECTION_CONCURRENCY, async (market) => {
                if (!ctx.canContinue()) return;
                const scoped = listingRows.filter((row) => !row.hostId && row.searchLocation === market);
                if (scoped.length) await attachListingDetails(scoped, market, input, client, ctx);
            });
        }

        summary.hostDetailsAttached = [...listingRows, ...urlRows].filter((row) => row.hostId).length;

        // ── Stream every finished row to the dataset ──────────────────────────
        for (const row of listingRows) {
            if (!ctx.canContinue()) break;
            await ctx.pushData(row);
            summary.listingsExported += 1;
        }
        for (const row of urlRows) {
            if (!ctx.canContinue()) break;
            await ctx.pushData(row);
            summary.listingsExported += 1;
        }
        for (const row of hostRows) {
            if (!ctx.canContinue()) break;
            await ctx.pushData(row);
            summary.hostsExported += 1;
        }
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info('User spending limit reached — run finished gracefully.');
        } else {
            summary.errors.push(safeErrorMessage(error));
            log.error('The run stopped early. No further rows were collected.');
        }
    }

    summary.spendingLimitReached = spendingLimitReached;
    summary.freeTierLimitReached = freeTierLimitReached;

    return summary;
}
