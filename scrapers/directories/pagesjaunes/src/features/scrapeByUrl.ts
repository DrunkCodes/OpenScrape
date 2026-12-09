/**
 * Scrape By URL — accepts listing or profile URLs. A canonical listing URL
 * expands into one record per business card; a profile URL yields one record.
 */
import type { NormalizedInput, RunContext, UrlScrapeRecord } from '../types.js';
import type { PagesJaunesClient } from '../utils/pagesjaunesClient.js';
import { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import {
    parseListingItems,
    parseListingCardExtras,
    parseProfilePage,
} from '../utils/parse.js';
import { extractProId } from '../utils/pagesjaunesClient.js';

function classify(url: string): 'listing' | 'profile' | null {
    if (/\/pros\/\d+/.test(url)) return 'profile';
    if (/\/annuaire\//.test(url)) return 'listing';
    return null;
}

export async function runScrapeByUrlFeature(
    input: NormalizedInput,
    client: PagesJaunesClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls.filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeMissing('—'));
        return;
    }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    for (const raw of urls) {
        if (!(await state.canContinue(maxItems))) return;
        const url = raw.trim();
        const kind = classify(url);
        if (!kind) {
            ctx.log.warning(LogMessages.scrapeMissing(url));
            continue;
        }

        try {
            const res = await client.fetchHtml(url);
            if (!res.ok || !res.body) {
                ctx.log.warning(LogMessages.scrapeFailed(url));
                continue;
            }

            if (kind === 'profile') {
                const profile = parseProfilePage(res.body, url);
                const rec: UrlScrapeRecord = {
                    featureType: 'scrape_by_url',
                    scrapedAt: new Date().toISOString(),
                    url,
                    pageType: 'profile',
                    name: profile.name,
                    proId: profile.proId ?? extractProId(url),
                    phone: profile.phone,
                    street: profile.street,
                    city: profile.city,
                    zipCode: profile.zipCode,
                    rating: profile.rating,
                    reviewCount: profile.reviewCount,
                    categories: profile.categories,
                    website: profile.website,
                    description: profile.description,
                    data: {
                        emails: profile.emails,
                        socials: profile.socials,
                        siret: profile.siret,
                        siren: profile.siren,
                        legalForm: profile.legalForm,
                        openingHours: profile.openingHours,
                        geo: profile.geo,
                    },
                };
                const ok = await ctx.pushData(rec, `url:${url}`);
                if (!ok) return;
            } else {
                const items = parseListingItems(res.body);
                const extras = parseListingCardExtras(res.body);
                if (!items.length) {
                    ctx.log.warning(LogMessages.scrapeMissing(url));
                    continue;
                }
                for (const item of items) {
                    if (!(await state.canContinue(maxItems))) return;
                    const extra = extras.get(item.proId ?? '') ?? null;
                    const rec: UrlScrapeRecord = {
                        featureType: 'scrape_by_url',
                        scrapedAt: new Date().toISOString(),
                        url,
                        pageType: 'listing',
                        name: item.name,
                        proId: item.proId,
                        phone: null,
                        street: item.street,
                        city: item.city,
                        zipCode: item.zipCode,
                        rating: extra?.rating ?? null,
                        ratingSource: extra?.ratingSource ?? undefined,
                        reviewCount: extra?.reviewCount ?? null,
                        categories: [],
                        website: extra?.website ?? null,
                        description: extra?.description ?? null,
                        data: {},
                    } as UrlScrapeRecord;
                    const ok = await ctx.pushData(rec, `url:${item.proId ?? item.name}`);
                    if (!ok) return;
                }
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(url));
        }
    }
    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}
