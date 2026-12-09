/**
 * Scrape By URL — accepts a business page (one full record), a category page
 * (one record per business on that page) or a city page (its catalog).
 */
import type { BusinessRecord, NormalizedInput, RunContext } from '../types.js';
import { ChamberClient } from '../utils/chamberofcommerceClient.js';
import { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { parseCards, parseProfilePage } from '../utils/parse.js';
import { buildListingDetailsRecord, buildUrlScrapeRecord } from '../utils/mapping.js';
import { listingIdFromUrl } from '../utils/slugs.js';
import { enrichRecords } from './enrich.js';

function classify(url: string): 'profile' | 'listing' | 'city' | null {
    try {
        const parsed = new URL(url);
        if (!/(^|\.)chamberofcommerce\.com$/i.test(parsed.hostname)) return null;
        const segments = parsed.pathname.split('/').filter(Boolean);
        if (segments[0] !== 'business-directory') return null;
        if (listingIdFromUrl(parsed.pathname)) return 'profile';
        // business-directory / state / city  → a city catalog
        if (segments.length <= 3) return 'city';
        return 'listing';
    } catch {
        return null;
    }
}

export async function runScrapeByUrlFeature(
    input: NormalizedInput,
    client: ChamberClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls.map((url) => url.trim()).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeMissing('—'));
        return;
    }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    for (const url of urls) {
        if (!(await state.canContinue(maxItems))) return;
        const kind = classify(url);
        if (!kind) {
            ctx.log.warning(LogMessages.scrapeMissing(url));
            continue;
        }

        try {
            const res = await client.fetchHtml(url);
            if (!res.ok || !res.body) {
                ctx.log.warning(res.transient ? LogMessages.scrapeFailed(url) : LogMessages.scrapeMissing(url));
                continue;
            }

            if (kind === 'profile') {
                const profile = parseProfilePage(res.body, url);
                const details = buildListingDetailsRecord(profile, url, url);
                const record = buildUrlScrapeRecord(
                    {
                        listingId: profile.listingId,
                        name: profile.name,
                        profileUrl: url,
                        category: profile.category,
                        street: profile.street,
                        city: profile.city,
                        state: profile.state,
                        zipCode: profile.zipCode,
                        location: profile.location,
                        phone: profile.phone,
                        rating: profile.rating,
                        reviewCount: profile.reviewCount,
                        verified: profile.verified,
                        imageUrl: profile.imageUrl,
                        priceRange: profile.priceRange,
                    },
                    url,
                    'profile',
                    1,
                );
                record.website = details.website;
                record.email = details.email;
                record.emails = details.emails;
                record.employees = details.employees;
                record.employeesMin = details.employeesMin;
                record.employeesMax = details.employeesMax;
                record.contactName = details.contactName;
                record.contactTitle = details.contactTitle;
                record.hours = details.hours;
                record.services = details.services;
                record.paymentMethods = details.paymentMethods;
                record.socials = details.socials;
                record.geo = details.geo;
                record.description = details.description;
                record.categories = details.categories;
                record.detailsFetched = details.found;

                const pushed = await ctx.pushData(record, `url:${url}`);
                if (!pushed) return;
                continue;
            }

            const cards = parseCards(res.body);
            if (!cards.length) {
                ctx.log.warning(LogMessages.scrapeMissing(url));
                continue;
            }

            const pending: Array<{ record: BusinessRecord; dedupeKey: string }> = [];
            let position = 0;
            for (const card of cards) {
                position += 1;
                pending.push({
                    record: buildUrlScrapeRecord(card, url, kind, position),
                    dedupeKey: `url:${url}:${card.listingId ?? card.name}`,
                });
            }

            // The enrich toggle applies here exactly as it does to search:
            // fill in more of the same rows, never change their count.
            if (input.enableLeadDetails) {
                await enrichRecords(
                    pending,
                    client,
                    ctx,
                    state,
                    maxItems,
                    Math.max(1, Math.min(input.concurrency, 8)),
                );
            }

            for (const { record, dedupeKey } of pending) {
                if (!(await state.canContinue(maxItems))) return;
                const pushed = await ctx.pushData(record, dedupeKey);
                if (!pushed) return;
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(url));
        }
    }

    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}
