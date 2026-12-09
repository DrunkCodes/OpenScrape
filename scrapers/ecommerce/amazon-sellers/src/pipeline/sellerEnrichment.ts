import { load } from 'cheerio';
import type { HttpClient } from '../utils/httpClient.js';
import { safeFetchMessage } from '../utils/httpClient.js';
import {
    buildSellerProfileUrl,
    isSellerPageMissing,
    parseSellerProfile,
} from '../parsers/sellerPage.js';
import { harvestEmailsFromWebsite } from '../utils/websiteEmails.js';
import { mergeEmails } from '../utils/email.js';
import { nowIso } from '../utils/parsing.js';
import { buildSellerCatalogUrl, parseProductCount } from '../parsers/sellerCatalog.js';
import type { AmazonCountryCode, SellerRecord } from '../types.js';
import type { DiscoveredSeller } from './sellerDiscovery.js';
import type { Logger } from './productSources.js';

/**
 * Stage 3: enrich each seller profile with contact details, and add website
 * emails when the profile has none.
 */
export async function enrichSellers(
    sellers: Map<string, DiscoveredSeller>,
    client: HttpClient,
    options: {
        country: AmazonCountryCode;
        harvestWebsiteEmails: boolean;
        websiteEmailMaxPages: number;
        countProducts: boolean;
        concurrency: number;
        log: Logger;
        /** Stream each enriched seller as soon as it is ready (keeps RAM flat). */
        onSeller?: (record: SellerRecord) => void | Promise<void>;
        /** Return false to stop further enrichment (budget/paywall reached). */
        shouldContinue?: () => boolean;
    },
): Promise<SellerRecord[]> {
    const items = [...sellers.values()];

    const records: SellerRecord[] = [];
    let stopped = false;

    for (let start = 0; start < items.length && !stopped; start += options.concurrency) {
        const batch = items.slice(start, start + options.concurrency);
        const settled = await Promise.all(
            batch.map(async (discovered) => {
                const url = buildSellerProfileUrl(discovered.sellerId, options.country);
                const sessionId = `s${Math.random().toString(36).slice(2, 10)}`;
                const record: SellerRecord = {
                    sellerId: discovered.sellerId,
                    country: options.country,
                    sellerUrl: url,
                    sellerName: null,
                    businessName: null,
                    businessAddress: null,
                    phone: null,
                    emails: [],
                    website: null,
                    websiteEmails: [],
                    allEmails: [],
                    positiveFeedbackPercent: null,
                    feedbackCount30d: null,
                    feedbackCount90d: null,
                    feedbackCount12m: null,
                    ratingsCount: null,
                    productCount: null,
                    products: discovered.products.map((p) => ({
                        asin: p.asin,
                        title: p.title,
                        price: p.price,
                    })),
                    foundVia: discovered.foundVia,
                    status: 'ok',
                    notes: null,
                    scrapedAt: nowIso(),
                };

                try {
                    const html = await client.fetchHtml(url, { country: options.country, sessionId });
                    if (isSellerPageMissing(html)) {
                        record.status = 'not_found';
                        record.notes = 'Seller profile page not found';
                        return record;
                    }
                    const profile = parseSellerProfile(html, load(html), discovered.sellerId);
                    Object.assign(record, profile);
                } catch (error) {
                    record.status = 'error';
                    // Fixed user-facing sentence only — never forward raw errors.
                    record.notes = `Profile unavailable: ${safeFetchMessage(error)}`;
                    return record;
                }

                // Catalog size: exact total from the merchant-filtered search page.
                if (options.countProducts) {
                    try {
                        const countHtml = await client.fetchHtml(
                            buildSellerCatalogUrl(discovered.sellerId, options.country),
                            { country: options.country, sessionId },
                        );
                        record.productCount = parseProductCount(countHtml);
                        if (record.productCount === null) record.notes = 'Listing count unavailable';
                    } catch {
                        record.productCount = null;
                        record.notes = [record.notes, 'Listing count unavailable'].filter(Boolean).join(' | ');
                    }
                }

                // Website contacts when the profile itself had no email.
                if (options.harvestWebsiteEmails && record.emails.length === 0 && record.website) {
                    try {
                        const harvest = await harvestEmailsFromWebsite(client, record.website, {
                            country: options.country,
                            maxPages: options.websiteEmailMaxPages,
                        });
                        record.websiteEmails = harvest.emails;
                        record.notes = [
                            record.notes,
                            harvest.emails.length > 0 ? 'Email found on website' : 'No email on website',
                        ].filter(Boolean).join(' | ');
                    } catch {
                        record.notes = [record.notes, 'Website contact lookup failed']
                            .filter(Boolean)
                            .join(' | ');
                    }
                } else if (!record.website) {
                    const contactNote = record.emails.length ? 'Email on seller profile' : 'No website listed';
                    record.notes = [record.notes, contactNote].filter(Boolean).join(' | ');
                }

                record.allEmails = mergeEmails(record.emails, record.websiteEmails);
                options.log.info(
                    `[profile] ${record.sellerId} "${record.sellerName ?? '?'}": ` +
                        `${record.allEmails.length} email(s), ${record.phone ? 'phone, ' : ''}${record.website ? 'website, ' : 'no website, '}` +
                        `${record.productCount !== null ? `${record.productCount} listing(s)` : 'listing count n/a'}`,
                );
                return record;
            }),
        );

        for (const record of settled) {
            if (record === null) continue;
            records.push(record);
            if (options.onSeller) await options.onSeller(record);
        }
        if (options.shouldContinue && !options.shouldContinue()) stopped = true;
    }

    return records;
}
