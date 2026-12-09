/**
 * Contact enrichment (opt-in).
 *
 * Attaches a venue's own website, phone number and email addresses to a record.
 *
 * Design notes:
 *  - A record is only ever enriched from a place entry that clears a strict
 *    identity bar — a strong name match *and* proximity. A wrong website is
 *    worse than no website, so an uncertain result is reported as such and the
 *    record is exported untouched.
 *  - Enrichment never overwrites anything the venue itself published; it only
 *    fills gaps.
 *  - Lookups run on a small worker pool that the run keeps fed one batch ahead
 *    of the push loop (`enqueue`), so resolution overlaps the run's own work
 *    instead of blocking between pages. `prefetch` is the blocking form —
 *    queue and wait — for phases with nothing left to overlap.
 *  - Expected to be applied to fewer records than are collected (for example
 *    when filters reject a row before it is pushed). It is deliberately best
 *    effort: it never throws, so it can never fail a run.
 */

import type { ContactClient, PlaceCandidate } from '../clients/contactClient.js';
import { ENRICHMENT } from '../config/constants.js';
import type { EnrichmentSummary, RunLogger, VenueRecord } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { normalizeName, selectPlaceMatch } from '../utils/match.js';
import {
    crawlWebsiteForContacts,
    isGenericEmail,
    normalizeWebsiteUrl,
    socialsByPlatform,
} from '../utils/websiteContacts.js';

export interface ContactEnricherOptions {
    /** Venues resolved in parallel. Each lookup is independent. */
    concurrency?: number;
    /** Contact pages read per website while no email has been found yet. */
    maxContactPages?: number;
}

function readInt(value: string | undefined, fallback: number, min: number, max: number): number {
    const parsed = Number.parseInt(value ?? '', 10);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(Math.max(parsed, min), max);
}

/**
 * Owner-only knobs, read from the environment so enrichment can be tuned from
 * the Console without a code change. Both have sensible defaults.
 */
export function readEnrichmentOptions(): Required<ContactEnricherOptions> {
    return {
        concurrency: readInt(process.env.ENRICHMENT_CONCURRENCY, ENRICHMENT.concurrency, 1, 16),
        maxContactPages: readInt(process.env.ENRICHMENT_MAX_PAGES, ENRICHMENT.maxContactPages, 0, 10),
    };
}

export class ContactEnricher {
    private readonly client: ContactClient;
    private readonly log: RunLogger;
    private readonly concurrency: number;
    private readonly maxContactPages: number;

    /** Resolved records waiting to be pushed, dropped as soon as they are used. */
    private readonly prepared = new Map<string, VenueRecord>();

    /** Records queued for resolution, FIFO. */
    private readonly pending: VenueRecord[] = [];
    private readonly pendingKeys = new Set<string>();

    /** Lookups currently running. */
    private readonly inflightKeys = new Set<string>();
    private inFlight = 0;

    /** Per-record readiness — woken when that venue's lookup lands. */
    private readonly keyWaiters = new Map<string, Array<() => void>>();

    /** Woken when the pool is completely idle. */
    private idleWaiters: Array<() => void> = [];

    private readonly counts = {
        matched: 0,
        notFound: 0,
        failed: 0,
        skipped: 0,
        withWebsite: 0,
        withPhone: 0,
        withEmail: 0,
        withSocials: 0,
    };

    constructor(client: ContactClient, log: RunLogger, options: ContactEnricherOptions = {}) {
        this.client = client;
        this.log = log;
        this.concurrency = Math.max(1, options.concurrency ?? 4);
        this.maxContactPages = Math.max(0, options.maxContactPages ?? 4);
    }

    /** Stable cache key — matches the run's own dedupe identity. */
    static keyFor(record: VenueRecord): string {
        if (record.venueId != null) return `id:${record.venueId}`;
        if (record.slug) return `slug:${record.slug}`;
        if (record.sourceUrl) return `url:${record.sourceUrl}`;
        return `name:${normalizeName(record.name ?? '')}@${record.latitude ?? ''},${record.longitude ?? ''}`;
    }

    /**
     * Accept records for background resolution and return immediately. The
     * worker pool starts on them straight away; call `waitIdle()` before
     * reading any of the results.
     */
    enqueue(records: VenueRecord[]): void {
        for (const record of records) {
            const key = ContactEnricher.keyFor(record);
            if (this.prepared.has(key) || this.pendingKeys.has(key)) continue;
            this.pendingKeys.add(key);
            this.pending.push(record);
        }
        this.pump();
    }

    /** Wait until every record enqueued so far has been resolved. */
    async waitIdle(): Promise<void> {
        while (this.inFlight > 0 || this.pending.length > 0) {
            await new Promise<void>((resolve) => this.idleWaiters.push(resolve));
        }
    }

    /**
     * Resolve a batch to completion before returning. Best-effort: every
     * failure is absorbed and reflected in the record's own status.
     */
    async prefetch(records: VenueRecord[]): Promise<void> {
        this.enqueue(records);
        await this.waitIdle();
    }

    /**
     * Attach contact details to one record. Waits only for that venue's own
     * lookup, so a push never queues behind later venues. Never throws.
     */
    async enrich(record: VenueRecord): Promise<VenueRecord> {
        const key = ContactEnricher.keyFor(record);
        if (!this.prepared.has(key)) {
            if (this.pendingKeys.has(key) || this.inflightKeys.has(key)) {
                await this.whenReady(key);
            } else {
                // Not queued (e.g. an un-enriched duplicate arriving late) — resolve now.
                await this.prepare(record);
            }
        }
        const resolved = this.prepared.get(key) ?? record;
        this.prepared.delete(key);
        this.tally(resolved);
        return resolved;
    }

    get summary(): EnrichmentSummary {
        return {
            enabled: true,
            attempted: this.counts.matched + this.counts.notFound + this.counts.failed + this.counts.skipped,
            enriched: this.counts.matched,
            notFound: this.counts.notFound,
            failed: this.counts.failed,
            skippedNoLocation: this.counts.skipped,
            withWebsite: this.counts.withWebsite,
            withPhone: this.counts.withPhone,
            withEmail: this.counts.withEmail,
            withSocials: this.counts.withSocials,
        };
    }

    private tally(record: VenueRecord): void {
        switch (record.enrichmentStatus) {
            case 'enriched':
            case 'partial':
                this.counts.matched += 1;
                break;
            case 'not_found':
                this.counts.notFound += 1;
                break;
            case 'failed':
                this.counts.failed += 1;
                break;
            case 'skipped_no_location':
                this.counts.skipped += 1;
                break;
            default:
                break;
        }
        if (record.website) this.counts.withWebsite += 1;
        if (record.phone) this.counts.withPhone += 1;
        if (record.emails.length) this.counts.withEmail += 1;
        if (record.socials.length) this.counts.withSocials += 1;
    }

    /** Start lookups while the pool has free hands. */
    private pump(): void {
        while (this.inFlight < this.concurrency && this.pending.length > 0) {
            const record = this.pending.shift()!;
            const key = ContactEnricher.keyFor(record);
            this.pendingKeys.delete(key);
            this.inflightKeys.add(key);
            this.inFlight += 1;
            this.prepare(record)
                .catch(() => {
                    // prepare is best-effort by design; nothing may escape it.
                })
                .finally(() => {
                    this.prepared.set(key, record);
                    this.inflightKeys.delete(key);
                    this.inFlight -= 1;
                    this.wakeKey(key);
                    if (this.inFlight === 0 && this.pending.length === 0) {
                        const waiters = this.idleWaiters;
                        this.idleWaiters = [];
                        for (const wake of waiters) wake();
                    } else {
                        this.pump();
                    }
                });
        }
    }

    /** Wake everything waiting on one venue's lookup. */
    private wakeKey(key: string): void {
        const waiters = this.keyWaiters.get(key);
        if (!waiters) return;
        this.keyWaiters.delete(key);
        for (const wake of waiters) wake();
    }

    /** Wait until the given queued venue's lookup has landed. */
    private whenReady(key: string): Promise<void> {
        if (this.prepared.has(key)) return Promise.resolve();
        return new Promise<void>((resolve) => {
            const waiters = this.keyWaiters.get(key);
            if (waiters) waiters.push(resolve);
            else this.keyWaiters.set(key, [resolve]);
        });
    }

    private async prepare(record: VenueRecord): Promise<void> {
        if (!record.name || record.latitude == null || record.longitude == null) {
            record.enrichmentStatus = 'skipped_no_location';
            return;
        }

        let candidates: PlaceCandidate[];
        try {
            candidates = await this.client.lookupPlace({
                query: record.name,
                latitude: record.latitude,
                longitude: record.longitude,
            });
        } catch {
            // One fixed, user-safe line — the reason is never surfaced.
            this.log.warning(LogMessages.enrichmentUnavailable);
            record.enrichmentStatus = 'failed';
            return;
        }

        const match = selectPlaceMatch(
            { name: record.name, latitude: record.latitude, longitude: record.longitude },
            candidates,
        );
        if (!match) {
            record.enrichmentStatus = 'not_found';
            return;
        }

        const place = match.place;
        // Gap-filling only: a published value always wins.
        if (!record.website) record.website = normalizeWebsiteUrl(place.website);
        if (!record.phone) record.phone = place.phone;
        if (!record.googlePlaceId) record.googlePlaceId = place.placeId;

        if (record.website) {
            const contacts = await crawlWebsiteForContacts(
                record.website,
                (url) => this.client.fetchPage(url),
                this.maxContactPages,
            );
            if (contacts.emails.length) {
                record.emails = contacts.emails;
                record.email = contacts.emails[0] ?? null;
                record.emailIsGeneric = record.email ? isGenericEmail(record.email) : null;
            }
            if (contacts.socials.length) {
                record.socials = contacts.socials;
                const byPlatform = socialsByPlatform(contacts.socials);
                record.instagram = byPlatform.instagram;
                record.facebook = byPlatform.facebook;
                record.x = byPlatform.x;
                record.tiktok = byPlatform.tiktok;
            }
        }

        record.enrichmentMatchConfidence = Math.round(match.similarity * 100) / 100;
        record.enrichmentDistanceMeters = match.distanceMeters != null ? Math.round(match.distanceMeters) : null;
        record.enrichedAt = new Date().toISOString();
        record.enrichmentStatus = record.website || record.phone ? 'enriched' : 'partial';
    }
}
