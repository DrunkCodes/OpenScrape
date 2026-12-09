import type { ActorInput, NormalizedInput } from './types.js';
import { ALL_COUNTRY_CODES } from './config/countries.js';
import type { AmazonCountryCode } from './types.js';

function toList(value: string | string[] | undefined): string[] {
    if (!value) return [];
    const raw = Array.isArray(value) ? value : value.split(/[\n,]/);
    return raw.map((s) => s.trim()).filter(Boolean);
}

function positiveInt(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function normalizeCountry(value: string | undefined): AmazonCountryCode {
    const code = (value ?? 'US').trim().toUpperCase();
    return (ALL_COUNTRY_CODES as string[]).includes(code) ? (code as AmazonCountryCode) : 'US';
}

function extractSellerIdFromUrl(url: string): string | null {
    const match = url.match(/[?&]seller=([A-Z0-9]{8,20})/i);
    return match ? match[1].toUpperCase() : null;
}

function extractAsinFromUrl(url: string): string | null {
    const match = url.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i);
    return match ? match[1].toUpperCase() : null;
}

function normalizeRankList(value: string | undefined): 'bestsellers' | 'new-releases' | 'movers-shakers' {
    const raw = (value ?? '').trim().toLowerCase();
    if (raw === 'new-releases' || raw === 'newreleases') return 'new-releases';
    if (raw === 'movers-shakers' || raw === 'movers-and-shakers' || raw === 'trending') return 'movers-shakers';
    return 'bestsellers';
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const rankList = normalizeRankList(rawInput.rankListType);

    return {
        keywordSearch: {
            enabled: rawInput.enableKeywordSearch !== false,
            keywords: toList(rawInput.keywords),
            maxSellers: positiveInt(rawInput.maxSellersPerKeyword, 10),
        },
        categoryRankings: {
            enabled: rawInput.enableCategoryRankings === true,
            rankList,
            category: (rawInput.category ?? '').trim() || null,
            maxSellers: positiveInt(rawInput.maxSellersPerCategory, 10),
        },
        listingUrls: {
            enabled: rawInput.enableListingUrls === true,
            urls: toList(rawInput.categoryUrls),
            maxSellers: positiveInt(rawInput.maxSellersPerListing, 10),
        },
        sellerList: {
            enabled: rawInput.enableSellerList === true,
            sellerIds: toList(rawInput.sellerIds)
                .map((s) => s.toUpperCase())
                .concat(toList(rawInput.sellerUrls).map(extractSellerIdFromUrl).filter((s): s is string => Boolean(s))),
        },
        productLinks: {
            enabled: rawInput.enableProductLinks === true,
            asins: toList(rawInput.productUrls).map(extractAsinFromUrl).filter((s): s is string => Boolean(s)),
            maxOffersPerProduct: positiveInt(rawInput.maxOffersPerProduct, 10),
        },
        country: normalizeCountry(rawInput.country),
        maxDepth: positiveInt(rawInput.maxDepth, 10),
        enableLeadDetails: rawInput.enableLeadDetails !== false,
        includeEmailsFromWebsites: rawInput.includeEmailsFromWebsites === true,
        concurrency: Math.min(Math.max(positiveInt(rawInput.concurrency, 8), 1), 16),
        retries: Math.min(Math.max(positiveInt(rawInput.retries, 4), 1), 10),
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
