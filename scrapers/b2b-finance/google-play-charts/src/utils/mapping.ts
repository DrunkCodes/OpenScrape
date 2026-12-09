import type {
    AppSearchRecord, TopChartsRecord, AppDetailsRecord, DeveloperAppsRecord,
    SimilarAppsRecord, ReviewRecord, UrlScrapeRecord,
} from '../types.js';
import type { AppCard, AppDetail, ChartEntry, FeaturedReview } from './googlePlayClient.js';

export function nowIso(): string { return new Date().toISOString(); }

export function parseNumber(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const n = Number.parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
}

export function s(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/** "36.5M" / "1B+" / "10K" style counts → absolute number. */
export function parseCompactCount(text: string | null): number | null {
    if (!text) return null;
    const m = text.replace(/,/g, '').trim().match(/^([\d.]+)\s*([KMB])?\+?$/i);
    if (!m) return null;
    const base = Number.parseFloat(m[1]);
    if (!Number.isFinite(base)) return null;
    const mult = m[2]?.toUpperCase() === 'B' ? 1_000_000_000 : m[2]?.toUpperCase() === 'M' ? 1_000_000 : m[2]?.toUpperCase() === 'K' ? 1_000 : 1;
    return Math.round(base * mult);
}

/** "1B+ Downloads" / "5M+" → installs floor. */
export function parseInstallsMin(text: string | null): number | null {
    if (!text) return null;
    return parseCompactCount(text.replace(/downloads?/i, '').trim());
}

function appUrlOf(appId: string | null): string {
    return appId ? `https://play.google.com/store/apps/details?id=${appId}` : 'https://play.google.com/store/apps';
}

function coreFromCard(card: AppCard) {
    const price = card.priceText && !/install/i.test(card.priceText) ? parseNumber(card.priceText) : null;
    const isFree = card.priceText ? /install/i.test(card.priceText) : null;
    return {
        appId: card.appId,
        appUrl: appDetailsUrlOf(card.appId),
        title: card.title,
        developer: card.developer,
        developerId: null,
        developerUrl: null,
        iconUrl: card.iconUrl,
        rating: card.rating,
        ratingsCount: parseCompactCount(card.ratingsCountText),
        installs: card.installsText ? `${card.installsText} Downloads` : null,
        installsMin: parseInstallsMin(card.installsText),
        price,
        priceText: card.priceText,
        currency: price != null ? 'USD' : null,
        isFree,
        category: null,
        contentRating: card.contentRating,
    };
}

function appDetailsUrlOf(appId: string): string {
    return `https://play.google.com/store/apps/details?id=${encodeURIComponent(appId)}`;
}

function coreFromDetail(detail: AppDetail) {
    return {
        appId: detail.appId,
        appUrl: detail.url,
        title: detail.title,
        developer: detail.developer,
        developerId: detail.developerId,
        developerUrl: detail.developerUrl,
        iconUrl: detail.iconUrl,
        rating: detail.rating,
        ratingsCount: detail.ratingsCount,
        installs: detail.installsText ? `${detail.installsText} Downloads` : null,
        installsMin: parseInstallsMin(detail.installsText),
        price: detail.price,
        priceText: detail.priceText,
        currency: detail.currency,
        isFree: detail.price == null || detail.price === 0 ? true : false,
        category: detail.category,
        contentRating: detail.contentRating,
    };
}

/* ── Search ───────────────────────────────────────────────── */

export function mapSearchCard(card: AppCard, position: number): AppSearchRecord {
    return {
        featureType: 'app_search',
        scrapedAt: nowIso(),
        url: appDetailsUrlOf(card.appId),
        ...coreFromCard(card),
        description: null,
        screenshotUrls: [],
        updatedOn: null,
        version: null,
        whatsNew: null,
        position,
        detailsFetched: false,
    };
}

/** Merge a full record into its search row — one row per app, never two. */
export function enrichSearchCard(base: AppSearchRecord, detail: AppDetail): AppSearchRecord {
    return {
        ...base,
        title: detail.title ?? base.title,
        developer: detail.developer ?? base.developer,
        developerId: detail.developerId ?? base.developerId,
        developerUrl: detail.developerUrl ?? base.developerUrl,
        iconUrl: detail.iconUrl ?? base.iconUrl,
        rating: detail.rating ?? base.rating,
        ratingsCount: detail.ratingsCount ?? base.ratingsCount,
        installs: detail.installsText ? `${detail.installsText} Downloads` : base.installs,
        installsMin: detail.installsText ? parseInstallsMin(detail.installsText) : base.installsMin,
        price: detail.price ?? base.price,
        priceText: detail.priceText ?? base.priceText,
        currency: detail.currency ?? base.currency,
        isFree: detail.price == null || detail.price === 0 ? true : (base.isFree ?? false),
        category: detail.category ?? base.category,
        contentRating: detail.contentRating ?? base.contentRating,
        description: detail.description,
        screenshotUrls: detail.screenshotUrls,
        updatedOn: detail.updatedOn,
        whatsNew: detail.whatsNew,
        detailsFetched: true,
    };
}

/* ── Charts ───────────────────────────────────────────────── */

export function mapChartEntry(entry: ChartEntry, chartName: string, rank: number): TopChartsRecord {
    const price = entry.priceText && !/install/i.test(entry.priceText) ? parseNumber(entry.priceText) : null;
    return {
        featureType: 'top_charts',
        scrapedAt: nowIso(),
        url: appDetailsUrlOf(entry.appId),
        appId: entry.appId,
        appUrl: appDetailsUrlOf(entry.appId),
        title: entry.title,
        developer: entry.developer,
        developerId: null,
        developerUrl: null,
        iconUrl: entry.iconUrl,
        rating: entry.rating,
        ratingsCount: null,
        installs: entry.installsText ? `${entry.installsText} Downloads` : null,
        installsMin: parseInstallsMin(entry.installsText),
        price,
        priceText: entry.priceText,
        currency: price != null ? 'USD' : null,
        isFree: entry.isFree,
        category: entry.category,
        contentRating: entry.contentRating,
        chartName,
        chartRank: rank,
        description: entry.description ? entry.description.slice(0, 280) : null,
        screenshotUrls: entry.screenshotUrls,
        updatedOn: null,
        version: null,
        position: rank,
        detailsFetched: false,
    };
}

export function mapChartCard(card: AppCard, chartName: string, rank: number): TopChartsRecord {
    return {
        featureType: 'top_charts',
        scrapedAt: nowIso(),
        url: appDetailsUrlOf(card.appId),
        ...coreFromCard(card),
        chartName,
        chartRank: rank,
        description: null,
        screenshotUrls: [],
        updatedOn: null,
        version: null,
        position: rank,
        detailsFetched: false,
    };
}

export function enrichChartCard(base: TopChartsRecord, detail: AppDetail): TopChartsRecord {
    const enriched = enrichSearchCard({ ...base, whatsNew: null, version: null, featureType: 'app_search', position: base.position } as AppSearchRecord, detail);
    return {
        ...base,
        ...enriched,
        featureType: 'top_charts',
        chartName: base.chartName,
        chartRank: base.chartRank,
        url: base.url,
        scrapedAt: base.scrapedAt,
    };
}

/* ── Details ──────────────────────────────────────────────── */

export function mapAppDetail(detail: AppDetail): AppDetailsRecord {
    return {
        featureType: 'app_details',
        scrapedAt: nowIso(),
        url: detail.url,
        ...coreFromDetail(detail),
        description: detail.description,
        shortDescription: detail.shortDescription,
        screenshotUrls: detail.screenshotUrls,
        videoUrl: detail.videoUrl,
        updatedOn: detail.updatedOn,
        releasedOn: null,
        version: null,
        size: null,
        requiresAndroid: null,
        whatsNew: detail.whatsNew,
        editorsChoice: detail.editorsChoice,
        containsAds: detail.containsAds,
        inAppPurchases: detail.inAppPurchases,
        developerEmail: detail.developerEmail,
        developerWebsite: detail.developerWebsite,
        privacyPolicyUrl: detail.privacyPolicyUrl,
        reviewsCount: detail.reviewsCount,
        ratingsHistogram: null,
    };
}

/* ── Developer / similar ──────────────────────────────────── */

export function mapDeveloperCard(card: AppCard, developerQuery: string, developerName: string | null, position: number): DeveloperAppsRecord {
    return {
        featureType: 'developer_apps',
        scrapedAt: nowIso(),
        url: appDetailsUrlOf(card.appId),
        ...coreFromCard(card),
        developer: card.developer ?? developerName,
        developerQuery,
        description: null,
        position,
    };
}

export function mapSimilarCard(card: AppCard, similarToAppId: string, position: number): SimilarAppsRecord {
    return {
        featureType: 'similar_apps',
        scrapedAt: nowIso(),
        url: appDetailsUrlOf(card.appId),
        ...coreFromCard(card),
        similarToAppId,
        description: null,
        position,
    };
}

/* ── Reviews ──────────────────────────────────────────────── */

export function mapFeaturedReview(
    review: FeaturedReview,
    appId: string,
    appUrl: string,
    appTitle: string | null,
    position: number,
): ReviewRecord {
    return {
        featureType: 'app_reviews',
        scrapedAt: nowIso(),
        url: appUrl,
        appId,
        appUrl,
        appTitle,
        author: review.author,
        authorAvatarUrl: review.authorAvatarUrl,
        rating: review.rating,
        title: null,
        text: review.text,
        reviewDate: review.reviewDate,
        helpfulCount: review.helpfulCount,
        appVersion: null,
        developerReply: null,
        developerReplyDate: null,
        position,
    };
}

/* ── URL scrape ───────────────────────────────────────────── */

export function mapUrlScrape(detail: AppDetail, url: string, pageType: string): UrlScrapeRecord {
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url,
        pageType,
        appId: detail.appId,
        title: detail.title,
        rating: detail.rating,
        installs: detail.installsText,
        developer: detail.developer,
        data: {},
    };
}

export function mapUrlCard(card: AppCard, url: string, pageType: string): UrlScrapeRecord {
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url,
        pageType,
        appId: card.appId,
        title: card.title,
        rating: card.rating,
        installs: card.installsText,
        developer: card.developer,
        data: {},
    };
}

export function appUrlFallback(): string {
    return appUrlOf(null);
}
