/**
 * Scrape By URL — read specific business profiles directly.
 * Profile details and lead details enrich the row in place when enabled.
 */
import type { DatasetRecord, NormalizedInput, ProRecord } from '../types.js';
import type { AngiClient } from '../utils/angiClient.js';
import { LogMessages } from '../utils/actorLog.js';
import { DETAIL_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import { mergeLeadDetails, mergeProfile, parseProfilePage, parseReviewsPage } from '../utils/mapping.js';
import { discoverWebsiteAndContacts } from '../utils/leadDiscovery.js';
import { RunState } from '../utils/runState.js';
import { absoluteUrl, extractProId, isSupportedUrl, slugify } from '../utils/slugs.js';
import type { FeatureContext } from './proSearch.js';

function categoryFromUrl(url: string): string | null {
    const match = url.match(/\/companylist\/us\/[a-z]{2}\/[a-z0-9-]+\/([^/]+?)-reviews-\d+\.htm/i);
    if (!match) return null;
    return slugify(match[1].replace(/-\d+$/, '')) || null;
}

function cityFromUrl(url: string): string | null {
    const match = url.match(/\/companylist\/us\/[a-z]{2}\/([a-z0-9-]+)\//i);
    if (!match) return null;
    return match[1]
        .split('-')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ');
}

export async function runScrapeByUrlFeature(
    input: NormalizedInput,
    client: AngiClient,
    ctx: FeatureContext,
): Promise<number> {
    const urls = input.scrapeUrls.filter(Boolean);
    if (!urls.length) {
        ctx.log.warning('Scrape By URL is enabled but the URL list is empty.');
        return 0;
    }

    const state = new RunState();
    let saved = 0;

    ctx.log.info(LogMessages.scrapeStart(urls.length));

    for (const raw of urls) {
        if (!ctx.state.canContinue() || !(await state.canContinue(input.maxItems))) break;

        const profileUrl = absoluteUrl(raw.trim());
        if (!isSupportedUrl(profileUrl) || !/-reviews-\d+\.htm/i.test(profileUrl)) {
            ctx.log.warning(LogMessages.scrapeInvalid(raw.trim()));
            continue;
        }

        const category = categoryFromUrl(profileUrl);
        const base: ProRecord = {
            type: 'pro',
            featureType: 'scrape_by_url',
            platform: 'angi',
            name: 'Unknown business',
            profileUrl,
            proId: extractProId(profileUrl),
            category,
            categoryLabel: category,
            services: [],
            serviceCategories: [],
            rating: null,
            reviewCount: null,
            reviewBreakdown: [],
            street: null,
            city: null,
            state: null,
            zipCode: null,
            location: cityFromUrl(profileUrl),
            areaServed: null,
            phone: null,
            phones: [],
            website: null,
            websiteDomain: null,
            websiteConfidence: null,
            websiteScore: null,
            email: null,
            emails: [],
            socials: {},
            facebookUrl: null,
            instagramUrl: null,
            linkedinUrl: null,
            description: null,
            businessHighlights: [],
            amenities: {},
            badges: [],
            acceptedPayments: [],
            faqs: [],
            inBusinessSince: null,
            yearsInBusiness: null,
            responseTime: null,
            responseRate: null,
            homeownerRecommendation: null,
            recentQuoteRequests: null,
            reviewSnippet: null,
            logoUrl: null,
            imageUrl: null,
            images: [],
            detailsFetched: false,
            leadDetails: false,
            scrapedAt: new Date().toISOString(),
            searchCategory: null,
            searchLocation: null,
            searchTaskIndex: null,
            searchTaskLabel: null,
            position: null,
        };

        // A profile link is always read in full: that is what the user asked for.
        let record = base;
        let profileHtml: string | null = null;
        try {
            const page = await client.fetchPage(profileUrl);
            if (page.missing) {
                ctx.log.warning(LogMessages.scrapeMissing(profileUrl));
                continue;
            }
            if (page.ok) {
                // The same page is review page 1 — never fetched twice.
                profileHtml = page.body;
                record = mergeProfile(base, parseProfilePage(page.body, category));
            } else {
                ctx.log.warning(LogMessages.scrapeFailed(profileUrl));
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(profileUrl));
        }

        if (!record.name || record.name === 'Unknown business') {
            ctx.log.warning(LogMessages.scrapeMissing(profileUrl));
            continue;
        }

        if (input.enableLeadDetails) {
            try {
                const found = await discoverWebsiteAndContacts(client, {
                    name: record.name,
                    city: record.city || record.location?.split(',')[0]?.trim(),
                    state: record.state ?? undefined,
                    category: record.categoryLabel || record.category || undefined,
                    websiteHint: record.website ?? undefined,
                });
                if (found.website || found.emails.length || found.phones.length) {
                    record = mergeLeadDetails(record, found);
                }
            } catch {
                // Best effort — the business row is still exported.
            }
        }

        const key = record.profileUrl;
        const slot = await state.claimSlot(input.maxItems, key);
        if (slot === 'stop') break;
        if (slot === 'skip') continue;
        const ok = await ctx.pushData(record as unknown as DatasetRecord, key);
        if (!ok) {
            await state.releaseSlot(key);
            ctx.state.stop();
            break;
        }
        saved += 1;

        if (input.enableReviews) {
            await collectReviewsForRecord(record, input, client, ctx, state, profileHtml);
        }

        await jitterPause(150, 350);
    }

    ctx.log.info(LogMessages.scrapeDone(saved));
    return saved;
}

/** Reviews for a single scraped business, bounded by maxReviewsPerBusiness. */
async function collectReviewsForRecord(
    record: ProRecord,
    input: NormalizedInput,
    client: AngiClient,
    ctx: FeatureContext,
    state: RunState,
    profileHtml: string | null = null,
): Promise<void> {
    const wanted = Math.min(input.maxReviewsPerBusiness, 200);
    if (wanted < 1) return;

    const maxPages = Math.min(Math.ceil(wanted / 25), 20);
    let gathered = 0;

    const outcomes = await mapWithConcurrency(
        Array.from({ length: maxPages }, (_, index) => index + 1),
        Math.min(DETAIL_CONCURRENCY, 3),
        async (page) => {
            try {
                let html: string;
                if (page === 1 && profileHtml) {
                    html = profileHtml;
                } else {
                    const url = page > 1 ? `${record.profileUrl}?page=${page}` : record.profileUrl;
                    const outcome = await client.fetchPage(url);
                    if (!outcome.ok) return null;
                    html = outcome.body;
                }
                return parseReviewsPage(html, {
                    proId: record.proId,
                    proName: record.name,
                    profileUrl: record.profileUrl,
                    category: record.category,
                    location: record.location,
                }).items;
            } catch {
                return null;
            }
        },
    );

    for (const pageItems of outcomes) {
        if (!pageItems) continue;
        if (!pageItems.length) break;
        for (const review of pageItems) {
            if (gathered >= wanted) return;
            if (!ctx.state.canContinue() || !(await state.canContinue(input.maxItems))) return;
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
        // A short page means the end of the review list.
        if (pageItems.length < 25) return;
    }
}
