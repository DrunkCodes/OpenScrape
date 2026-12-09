/**
 * Venue details.
 *
 * Resolves specific venues the user already knows about — from venue URLs or
 * numeric venue ids — into the same flat profile record the other features
 * produce. Popular venues resolve quickly from their market; anything else is
 * resolved from a single pass over the catalog, and the pass stops as soon as
 * every requested venue has been found.
 */

import type { ResyClient } from '../clients/resyClient.js';
import { MARKET_COLLECTIONS, PAGE_SIZE } from '../config/constants.js';
import { MARKET_TABLE } from '../config/markets.js';
import { parseVenue, venueKey } from '../parsers/venue.js';
import type { NormalizedInput, RecordEnricher, RunLogger, VenueRecord } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import type { ScanState } from '../utils/scanState.js';

/** Max catalog pages scanned when resolving by id / unknown market. */
const MAX_CATALOG_PAGES = 200;
/** Max pages pulled per market collection while resolving. */
const MAX_MARKET_PAGES = 8;
/** Venues enriched and streamed per batch — keeps memory flat on long lists. */
const EMIT_BATCH_SIZE = 25;

interface VenueRef {
    raw: string;
    venueId: number | null;
    slug: string | null;
    marketCode: string | null;
}

function normalizeText(value: string): string {
    return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Map a city slug from a venue URL onto a known market code. */
function marketCodeFromCitySlug(citySlug: string | null): string | null {
    if (!citySlug) return null;
    const direct = MARKET_TABLE.find((market) => market.code === citySlug.toLowerCase());
    if (direct) return direct.code;

    // e.g. "new-york-ny" -> "new york"
    const withoutRegion = citySlug.replace(/-[a-z]{2,3}$/i, '');
    const wanted = normalizeText(withoutRegion.replace(/-/g, ' '));
    const match = MARKET_TABLE.find((market) => normalizeText(market.locality) === wanted);
    return match?.code ?? null;
}

function parseRef(raw: string, numericId?: number): VenueRef | null {
    const text = raw.trim();
    if (!text) return null;

    // Deep link form: resy://resy.com/VenueDetails?venue_id=123
    const deep = text.match(/venue_id=(\d+)/);
    const slugMatch = text.match(/\/venues\/([^/?#]+)/);
    const cityMatch = text.match(/\/cities\/([^/?#]+)/);
    const numericSlug = slugMatch && /^\d+$/.test(slugMatch[1]) ? Number(slugMatch[1]) : null;

    const venueId = numericId ?? (deep ? Number(deep[1]) : null) ?? numericSlug ?? null;
    const slug = slugMatch && !numericSlug ? slugMatch[1] : null;

    if (venueId == null && !slug) return null;
    return {
        raw: text,
        venueId: Number.isFinite(venueId as number) ? (venueId as number) : null,
        slug,
        marketCode: marketCodeFromCitySlug(cityMatch?.[1] ?? null),
    };
}

class ResolutionIndex {
    private readonly byId = new Map<number, VenueRecord>();
    private readonly bySlug = new Map<string, VenueRecord>();

    consider(record: VenueRecord, wantedIds: Set<number>, wantedSlugs: Set<string>): void {
        if (record.venueId != null && wantedIds.has(record.venueId)) {
            if (!this.byId.has(record.venueId)) this.byId.set(record.venueId, record);
        }
        if (record.slug && wantedSlugs.has(record.slug.toLowerCase())) {
            const key = record.slug.toLowerCase();
            if (!this.bySlug.has(key)) this.bySlug.set(key, record);
        }
    }

    lookup(ref: VenueRef): VenueRecord | null {
        if (ref.venueId != null) return this.byId.get(ref.venueId) ?? null;
        if (ref.slug) return this.bySlug.get(ref.slug.toLowerCase()) ?? null;
        return null;
    }
}

export async function runVenueDetails(
    input: NormalizedInput,
    client: ResyClient,
    log: RunLogger,
    state: ScanState,
    enricher: RecordEnricher | null = null,
): Promise<number> {
    const refs: VenueRef[] = [];
    for (const url of input.venueUrls) {
        const ref = parseRef(url);
        if (ref) refs.push(ref);
    }
    for (const id of input.venueIds) {
        refs.push({ raw: String(id), venueId: id, slug: null, marketCode: null });
    }
    if (!refs.length) return 0;

    log.info(LogMessages.detailsStart(refs.length));

    const wantedIds = new Set<number>();
    const wantedSlugs = new Set<string>();
    for (const ref of refs) {
        if (ref.venueId != null) wantedIds.add(ref.venueId);
        if (ref.slug) wantedSlugs.add(ref.slug.toLowerCase());
    }

    const index = new ResolutionIndex();
    const scrapedAt = new Date().toISOString();
    const unresolved = () => refs.filter((ref) => !index.lookup(ref));

    const parseInto = (raw: unknown, marketCode: string | null, marketLabel: string | null): void => {
        const record = parseVenue(raw, {
            featureType: 'venue_details',
            marketCode,
            marketLabel,
            scrapedAt,
        });
        index.consider(record, wantedIds, wantedSlugs);
    };

    // Step 1 — resolve the easily reachable venues from their own market.
    const marketsToScan = new Set<string>();
    for (const ref of refs) if (ref.marketCode) marketsToScan.add(ref.marketCode);

    for (const marketCode of marketsToScan) {
        if (!unresolved().length) break;
        const market = MARKET_TABLE.find((entry) => entry.code === marketCode);
        for (const collection of MARKET_COLLECTIONS) {
            if (!unresolved().length) break;
            for (let page = 0; page < MAX_MARKET_PAGES; page += 1) {
                if (!unresolved().length) break;
                let venues: unknown[] | null = null;
                try {
                    venues = await client.listMarket({
                        marketCode,
                        collection,
                        day: input.searchTasks[0]?.day ?? new Date().toISOString().slice(0, 10),
                        partySize: 2,
                        limit: PAGE_SIZE.market,
                        offset: page * PAGE_SIZE.market,
                    });
                } catch {
                    log.warning(LogMessages.retry);
                    break;
                }
                if (!venues || !venues.length) break;
                for (const raw of venues) parseInto(raw, marketCode, market?.locality ?? null);
                if (venues.length < PAGE_SIZE.market) break;
            }
        }
    }

    // Step 2 — one catalog pass resolves anything still outstanding.
    if (unresolved().length) {
        const day = input.searchTasks[0]?.day ?? new Date().toISOString().slice(0, 10);
        let lastResolved = -1;
        for (let page = 0; page < MAX_CATALOG_PAGES; page += 1) {
            if (!unresolved().length) break;
            let venues: unknown[] | null = null;
            try {
                venues = await client.listCatalog({
                    day,
                    partySize: 2,
                    limit: PAGE_SIZE.catalog,
                    offset: page * PAGE_SIZE.catalog,
                });
            } catch {
                log.warning(LogMessages.retry);
                break;
            }
            if (!venues || !venues.length) break;
            for (const raw of venues) parseInto(raw, null, null);
            const resolvedSoFar = refs.length - unresolved().length;
            if (resolvedSoFar !== lastResolved) {
                lastResolved = resolvedSoFar;
                log.info(LogMessages.detailsProgress(resolvedSoFar, refs.length));
            }
            if (venues.length < PAGE_SIZE.catalog) break;
        }
    }

    // Step 3 — stream the resolved venues in the order they were requested,
    // a batch at a time, so a very long list never buffers in memory.
    const ordered: VenueRecord[] = [];
    for (const ref of refs) {
        const record = index.lookup(ref);
        if (!record) {
            log.warning(LogMessages.noVenueFound(ref.raw));
            continue;
        }
        if (!state.claim(`venue_details:${venueKey(record)}`)) continue;
        ordered.push(record);
    }

    let emitted = 0;
    // Keep the enrichment pool fed one window ahead: lookups for upcoming
    // batches run in the background while the current batch streams out.
    let nextWindow = 0;
    const queueWindow = () => {
        if (!enricher) return;
        const start = nextWindow * EMIT_BATCH_SIZE;
        if (start >= ordered.length) return;
        enricher.enqueue(ordered.slice(start, start + EMIT_BATCH_SIZE));
        nextWindow += 1;
    };

    queueWindow();
    for (let start = 0; start < ordered.length; start += EMIT_BATCH_SIZE) {
        if (!state.canContinue(input.maxItems)) break;
        const batch = ordered.slice(start, start + EMIT_BATCH_SIZE);
        queueWindow();
        for (const record of batch) {
            if (!state.canContinue(input.maxItems)) break;
            await state.push(record);
            emitted += 1;
            if (record.name) log.info(LogMessages.detailSaved(record.name));
        }
    }

    if (!emitted && refs.length) log.warning(LogMessages.detailFailed);
    return emitted;
}
