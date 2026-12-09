/**
 * Listing search: walks the selected metros and streams one row per listing.
 *
 * Every listing is exported — rows are never dropped for missing lead details, so
 * runtime and cost per 1,000 listings stay predictable.
 */

import { resolveMarket } from '../config/markets.js';
import type { LeadDetails, ListingRecord, NormalizedInput, RunContext } from '../types.js';
import { emptyLeadDetails, hasAnyLead, hasContactChannel } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { enrichLead } from '../utils/leadEnrichment.js';
import type { ListingClient, ListingSummary } from '../utils/listingClient.js';
import { parseListingAgent } from '../utils/parseAgents.js';
import type { RunState } from '../utils/runState.js';
import { pacing } from '../utils/shared.js';

/** How many summaries to request in one batch. */
const BATCH_SIZE = 40;
/** Safety ceiling on how many batches are walked per metro. */
const MAX_BATCHES_PER_METRO = 15;

/** Counters merged into the run summary. */
export interface SearchCounters {
    leadDetailsFound: number;
    leadDetailsMissing: number;
}

function text(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const out = String(value).trim();
    return out.length ? out : null;
}

function numeric(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
        const parsed = Number(value.replace(/[^0-9.-]/g, ''));
        if (Number.isFinite(parsed)) return parsed;
    }
    return null;
}

/** Reads a nested `{ value: … }` field. */
function wrapped(home: ListingSummary, key: string): unknown {
    const holder = home[key] as { value?: unknown } | undefined;
    return holder && typeof holder === 'object' ? holder.value : undefined;
}

/** Keeps only the statuses the user asked for. */
function matchesStatus(status: string | null, wanted: string[]): boolean {
    if (!wanted.length) return true;
    const value = (status ?? '').toLowerCase();
    return wanted.some((entry) => value.includes(entry.toLowerCase().replace('_', ' ')));
}

/** Everything the user asked to narrow the search to. */
function passesFilters(home: ListingSummary, input: NormalizedInput): boolean {
    const f = input.filters;
    const price = numeric(wrapped(home, 'price'));
    if (f.minPrice !== null && (price === null || price < f.minPrice)) return false;
    if (f.maxPrice !== null && (price === null || price > f.maxPrice)) return false;

    const beds = numeric(home.beds);
    if (f.minBeds !== null && (beds === null || beds < f.minBeds)) return false;
    if (f.maxBeds !== null && (beds === null || beds > f.maxBeds)) return false;

    const baths = numeric(home.baths);
    if (f.minBaths !== null && (baths === null || baths < f.minBaths)) return false;

    const sqft = numeric(wrapped(home, 'sqFt'));
    if (f.minSqft !== null && (sqft === null || sqft < f.minSqft)) return false;
    if (f.maxSqft !== null && (sqft === null || sqft > f.maxSqft)) return false;

    const days = numeric(wrapped(home, 'dom'));
    if (f.maxDaysOnMarket !== null && (days === null || days > f.maxDaysOnMarket)) return false;

    return matchesStatus(text(home.mlsStatus), f.statusFilter);
}

/** Builds the row written to the dataset. */
function buildRecord(
    home: ListingSummary,
    lead: LeadDetails,
    metroLabel: string,
    leadDetailsEnabled: boolean,
): ListingRecord {
    const street = text(wrapped(home, 'streetLine'));
    const city = text(home.city);
    const state = text(home.state);
    const zip = text(home.zip) ?? text(wrapped(home, 'postalCode'));
    const url = home.url
        ? home.url.startsWith('http')
            ? home.url
            : `https://www.redfin.com${home.url.startsWith('/') ? home.url : `/${home.url}`}`
        : null;

    const price = numeric(wrapped(home, 'price'));
    const sqft = numeric(wrapped(home, 'sqFt'));
    const locationHolder = home.latLong as { value?: { latitude?: number; longitude?: number } } | undefined;

    return {
        ...lead,
        featureType: 'property_listing',
        source: 'redfin',
        propertyId: home.propertyId != null ? String(home.propertyId) : null,
        listingId: home.listingId != null ? String(home.listingId) : null,
        url,
        address: [street, city, state, zip].filter(Boolean).join(', ') || null,
        street,
        city,
        state,
        zip,
        neighborhood: text(wrapped(home, 'location')),
        latitude: numeric(locationHolder?.value?.latitude),
        longitude: numeric(locationHolder?.value?.longitude),
        price,
        pricePerSqft: price !== null && sqft ? Math.round(price / sqft) : null,
        beds: numeric(home.beds),
        baths: numeric(home.baths),
        sqft,
        lotSize: numeric(wrapped(home, 'lotSize')),
        yearBuilt: numeric(wrapped(home, 'yearBuilt')),
        daysOnMarket: numeric(wrapped(home, 'dom')),
        hoa: numeric(wrapped(home, 'hoa')),
        propertyType: describePropertyType(home),
        status: text(home.mlsStatus),
        hasLeadDetails: hasContactChannel(lead),
        leadDetailsEnabled,
        searchLocation: metroLabel,
        scrapedAt: new Date().toISOString(),
    };
}

/** Friendly property-type label from the numeric type the listing carries. */
function describePropertyType(home: ListingSummary): string | null {
    const id = numeric(home.uiPropertyType) ?? numeric(home.propertyType);
    switch (id) {
        case 1:
            return 'House';
        case 2:
            return 'Condo';
        case 3:
            return 'Townhouse';
        case 4:
            return 'Multi-family';
        case 5:
            return 'Land';
        case 6:
            return 'Other';
        case 7:
            return 'Mobile';
        case 8:
            return 'Co-op';
        default:
            return null;
    }
}

/** True when a stop signal was returned (user's run budget reached). */
function isStop(signal: boolean | void): boolean {
    return signal === false;
}

/**
 * Walks every selected metro and exports one row per listing as soon as it is
 * ready. Returns `false` when collection was stopped early (run budget reached).
 */
export async function runListingSearch(
    input: NormalizedInput,
    client: ListingClient,
    ctx: RunContext,
    state: RunState,
    counters: SearchCounters,
): Promise<boolean> {
    for (const location of input.searchLocations) {
        if (!state.canContinue()) break;

        const market = resolveMarket(location);
        if (!market) continue;

        ctx.log.info(LogMessages.metroStart(market.label));
        let exported = 0;
        let batch = 1;

        while (
            exported < input.maxResultsPerSearch &&
            state.canContinue() &&
            batch <= MAX_BATCHES_PER_METRO
        ) {
            let homes: ListingSummary[];
            try {
                homes = await client.searchListings(market, {
                    batch,
                    batchSize: BATCH_SIZE,
                    propertyTypes: input.propertyTypes,
                });
            } catch {
                ctx.log.error(LogMessages.dataSourceUnavailable);
                return true;
            }

            if (!homes.length) break;

            const matching = homes.filter((home) => passesFilters(home, input));

            for (const home of matching) {
                if (exported >= input.maxResultsPerSearch || !state.canContinue()) break;
                if (home.propertyId === undefined || home.propertyId === null) continue;

                const claim = state.claimSlot(`property:${home.propertyId}`);
                if (claim === 'stop') break;
                if (claim === 'dupe') continue;

                let lead = emptyLeadDetails();
                if (input.enableLeadDetails && home.url) {
                    try {
                        const page = await client.fetchListingPage(home.url);
                        if (page) {
                            lead = parseListingAgent(page);
                            if (hasAnyLead(lead)) {
                                lead = await enrichLead(client, lead, {
                                    discoverWebsite: true,
                                });
                            }
                        }
                    } catch {
                        lead = emptyLeadDetails();
                    }
                    await pacing(120, 280);
                }

                const record = buildRecord(home, lead, market.label, input.enableLeadDetails);
                const signal = await ctx.pushData(record);

                if (record.hasLeadDetails) {
                    counters.leadDetailsFound += 1;
                    ctx.log.info(
                        LogMessages.leadFound(
                            record.address ?? market.label,
                            record.agentName ?? record.brokerName ?? 'agent',
                        ),
                    );
                } else {
                    counters.leadDetailsMissing += 1;
                    if (input.enableLeadDetails) {
                        ctx.log.info(LogMessages.leadMissing(record.address ?? market.label));
                    }
                }

                exported += 1;
                if (isStop(signal)) return false;
            }

            if (homes.length < BATCH_SIZE) break;
            batch += 1;
            await pacing(150, 350);
        }

        ctx.log.info(
            exported
                ? LogMessages.metroDone(market.label, exported)
                : LogMessages.metroEmpty(market.label),
        );
    }

    return true;
}

