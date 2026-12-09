/**
 * Field mapping for Thumbtack service pros.
 *
 * Everything here is presentation: raw page structures in, clean typed output
 * out. Nothing is filtered — a pro with missing details is still exported with
 * the details already collected.
 */
import type { ProRecord, ReviewRecord } from '../types.js';

export const SITE_ORIGIN = 'https://www.thumbtack.com';

export function nowIso(): string {
    return new Date().toISOString();
}

export function s(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
}

export function parseNumber(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const n = Number.parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
}

function obj(v: unknown): Record<string, unknown> | undefined {
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function arr(v: unknown): unknown[] {
    return Array.isArray(v) ? v : [];
}

/* ── Locations ─────────────────────────────────────────────── */

const STATE_NAME_TO_ABBR: Record<string, string> = {
    alabama: 'al',
    alaska: 'ak',
    arizona: 'az',
    arkansas: 'ar',
    california: 'ca',
    colorado: 'co',
    connecticut: 'ct',
    delaware: 'de',
    'district-of-columbia': 'dc',
    florida: 'fl',
    georgia: 'ga',
    hawaii: 'hi',
    idaho: 'id',
    illinois: 'il',
    indiana: 'in',
    iowa: 'ia',
    kansas: 'ks',
    kentucky: 'ky',
    louisiana: 'la',
    maine: 'me',
    maryland: 'md',
    massachusetts: 'ma',
    michigan: 'mi',
    minnesota: 'mn',
    mississippi: 'ms',
    missouri: 'mo',
    montana: 'mt',
    nebraska: 'ne',
    nevada: 'nv',
    'new-hampshire': 'nh',
    'new-jersey': 'nj',
    'new-mexico': 'nm',
    'new-york': 'ny',
    'north-carolina': 'nc',
    'north-dakota': 'nd',
    ohio: 'oh',
    oklahoma: 'ok',
    oregon: 'or',
    pennsylvania: 'pa',
    'rhode-island': 'ri',
    'south-carolina': 'sc',
    'south-dakota': 'sd',
    tennessee: 'tn',
    texas: 'tx',
    utah: 'ut',
    vermont: 'vt',
    virginia: 'va',
    washington: 'wa',
    'west-virginia': 'wv',
    wisconsin: 'wi',
    wyoming: 'wy',
};

const STATE_ABBRS = new Set(Object.values(STATE_NAME_TO_ABBR));

export function slugify(value: string): string {
    return value
        .trim()
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

export interface ParsedLocation {
    stateAbbr: string;
    stateSlug: string;
    citySlug: string;
    label: string;
}

/**
 * Parse a "City, ST" location (a bare state name or "City, State Name" also
 * work). Returns null when the state cannot be recognised — callers surface a
 * clear, feature-level message instead of guessing.
 */
export function parseLocation(raw: string): ParsedLocation | null {
    const value = raw.trim();
    if (!value) return null;

    const parts = value.split(',').map((p) => p.trim()).filter(Boolean);
    const city = slugify(parts[0] ?? '');
    const stateRaw = slugify(parts[1] ?? '');

    let stateSlug = '';
    if (stateRaw) {
        if (stateRaw.length === 2 && STATE_ABBRS.has(stateRaw)) stateSlug = stateRaw;
        else if (STATE_NAME_TO_ABBR[stateRaw]) stateSlug = STATE_NAME_TO_ABBR[stateRaw];
    } else if (parts.length === 1 && STATE_NAME_TO_ABBR[value.toLowerCase()]) {
        // A bare state name.
        stateSlug = STATE_NAME_TO_ABBR[value.toLowerCase()];
    }

    if (!stateSlug || !city) return null;
    return { stateAbbr: stateSlug.toUpperCase(), stateSlug, citySlug: city, label: `${parts[0]}, ${stateSlug.toUpperCase()}` };
}

/* ── Paths ─────────────────────────────────────────────────── */

export function buildCityPath(stateSlug: string, citySlug: string): string {
    return `/${stateSlug}/${citySlug}`;
}

export function buildCategoryPath(stateSlug: string, citySlug: string, categorySlug: string): string {
    return `/${stateSlug}/${citySlug}/${categorySlug}`;
}

/** A profile path becomes an absolute link (query parameters are dropped). */
export function toProfileUrl(pathOrUrl: string): string {
    const value = pathOrUrl.trim();
    const withoutQuery = value.split('?')[0].split('#')[0];
    if (withoutQuery.startsWith('http')) return withoutQuery;
    return `${SITE_ORIGIN}${withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`}`;
}

export function proSlugFromPath(path: string): string | null {
    const segments = path.split('?')[0].split('/').filter(Boolean);
    const serviceIndex = segments.lastIndexOf('service');
    if (serviceIndex > 0) return segments[serviceIndex - 1] ?? null;
    const index = segments.lastIndexOf('pro');
    return index >= 0 ? (segments[index + 1] ?? null) : null;
}

/* ── Card mapping ──────────────────────────────────────────── */

function formattedText(value: unknown): string | null {
    const node = obj(value);
    if (!node) return s(value);
    const segments = arr(node.segments)
        .map((segment) => s(obj(segment)?.text))
        .filter((text): text is string => Boolean(text));
    return segments.length ? segments.join('') : null;
}

function badgeList(summary: Record<string, unknown> | undefined, pills: unknown[]): string[] {
    const out: string[] = [];
    const badge = s(obj(summary?.badge)?.text);
    if (badge) out.push(badge);
    for (const raw of pills) {
        const text = s(obj(raw)?.text);
        if (text && !out.includes(text)) out.push(text);
    }
    return out;
}

function signalCodes(pro: Record<string, unknown>): string[] {
    return arr(pro.urgencySignals).map((signal) => String(signal).toUpperCase());
}

export interface CardContext {
    featureType: ProRecord['featureType'];
    category?: string | null;
    categorySlug?: string | null;
    stateAbbr?: string | null;
    searchCategory?: string | null;
    searchLocation?: string | null;
    searchTaskIndex?: number | null;
    searchTaskLabel?: string | null;
    position?: number | null;
}

/**
 * Map one pro card into an output record. `structured` is the matching
 * description block for the same pro, when one is present.
 */
export function mapProCard(
    pro: Record<string, unknown>,
    structured: Record<string, unknown> | undefined,
    ctx: CardContext,
): ProRecord {
    const path = String(pro.url ?? '');
    const summary = obj(obj(pro.businessSummaryPrefab)?.businessSummary);
    const reviewSummary = obj(obj(summary?.reviewSummaryPrefab)?.reviewSummary);
    const ratingValue = obj(reviewSummary?.averageRating);

    const facts = arr(pro.businessFacts);
    let hiresCount = parseNumber(pro.numHires);
    let areaServed: string | null = null;
    for (const raw of facts) {
        const fact = obj(raw);
        const icon = String(fact?.icon ?? '').toUpperCase();
        const description = s(fact?.description);
        if (!description) continue;
        if (icon === 'TROPHY') hiresCount = hiresCount ?? parseNumber(description);
        if (icon === 'MAP_PIN') areaServed = description.replace(/^Serves\s+/i, '');
    }

    const serviceList = String(pro.relevantServiceCategories ?? '')
        .split(',')
        .map((service) => service.trim())
        .filter(Boolean);

    const priceInfo = obj(pro.priceInfo);
    const startingPrice = s(priceInfo?.price) ?? s(priceInfo?.priceV2) ?? s(structured?.priceRange);

    const signals = signalCodes(pro);
    const badges = badgeList(summary, arr(pro.urgencySignalPills));

    const areaParts = (() => {
        const served = s(obj(structured?.areaServed)?.city);
        const region = s(obj(structured?.areaServed)?.state);
        if (served && region) return { city: served, state: region };
        return { city: null, state: null };
    })();
    const stateFromArea = areaParts.state ?? ctx.stateAbbr ?? null;
    const areaLabel =
        areaServed ??
        (areaParts.city && stateFromArea ? `${areaParts.city}, ${stateFromArea}` : null);

    const record: ProRecord = {
        type: 'pro',
        featureType: ctx.featureType,
        platform: 'thumbtack',
        name: s(summary?.businessName) ?? s(structured?.name) ?? 'Unknown pro',
        profileUrl: toProfileUrl(path),
        proId: s(pro.servicePk) ?? s(structured?.schemaId) ?? null,
        slug: proSlugFromPath(path),

        category: ctx.category ?? s(arr(structured?.offerCatalogServices)[0] ? obj(arr(structured?.offerCatalogServices)[0])?.name : null),
        categorySlug: ctx.categorySlug ?? null,
        services: serviceList.length ? serviceList : arr(structured?.offerCatalogServices)
            .map((entry) => s(obj(entry)?.name))
            .filter((name): name is string => Boolean(name)),
        serviceAreas: areaLabel ? [areaLabel] : [],

        city: obj(structured?.address)?.addressLocality ? s(obj(structured?.address)?.addressLocality) : areaParts.city,
        state: stateFromArea,
        zipCode: s(obj(structured?.address)?.postalCode),
        location: areaLabel,

        rating: parseNumber(ratingValue?.rating) ?? parseNumber(obj(structured?.averageRating)?.ratingValue),
        reviewCount: parseNumber(reviewSummary?.numReviews) ?? parseNumber(obj(structured?.averageRating)?.reviewCount),
        reviewQualifier: s(reviewSummary?.reviewQualifier),
        publishedReviewCount: null,
        latestReviewDate: null,

        badges,
        isTopPro: badges.includes('Top Pro') || signals.includes('TOP_PRO'),
        isLicensed: badges.includes('Licensed') || signals.includes('LICENSED'),
        isBackgroundChecked: badges.includes('Background Checked') || signals.includes('BACKGROUND_CHECKED'),

        hiresCount,
        responseTimeHours: parseNumber(pro.rankingAverageResponseTimeInHours),
        startingPrice,
        priceSource: startingPrice ? 'quoted' : null,
        highlightedReview: formattedText(pro.highlightedReview),
        thumbnailUrl: s(summary?.avatarURL),

        description: s(structured?.description),
        businessType: s(structured?.schemaType),
        foundingYear: s(structured?.foundingDate),
        numberOfEmployees: parseNumber(structured?.numberOfEmployees),

        searchCategory: ctx.searchCategory ?? null,
        searchLocation: ctx.searchLocation ?? null,
        searchTaskIndex: ctx.searchTaskIndex ?? null,
        searchTaskLabel: ctx.searchTaskLabel ?? null,
        position: ctx.position ?? null,
        detailsFetched: false,
        scrapedAt: nowIso(),
    };

    return record;
}

/* ── Profile mapping ───────────────────────────────────────── */

export interface ProfileData {
    name?: string | null;
    description?: string | null;
    businessType?: string | null;
    city?: string | null;
    state?: string | null;
    zipCode?: string | null;
    rating?: number | null;
    reviewCount?: number | null;
    thumbnailUrl?: string | null;
    reviews: ReviewRecord[];
}

function reviewEntries(graph: Record<string, unknown>[]): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (const node of graph) {
        for (const raw of arr(node.review)) {
            const entry = Array.isArray(raw) ? obj(raw[0]) : obj(raw);
            if (entry) out.push(entry);
        }
    }
    return out;
}

/** Turn a decoded profile document into the fields the run needs. */
export function mapProfile(
    graph: Record<string, unknown>[],
    profileUrl: string,
    ctx: { proId?: string | null; category?: string | null },
): ProfileData {
    const business = graph.find((node) => s(node.name)) ?? {};
    const address = obj(business.address);
    const aggregate = obj(business.aggregateRating);
    const city = s(address?.addressLocality);
    const state = s(address?.addressRegion);

    const reviews: ReviewRecord[] = [];
    for (const entry of reviewEntries(graph)) {
        const text = s(entry.description);
        const author = s(obj(entry.author)?.name);
        const date = s(entry.datePublished);
        if (!text && !author) continue;
        reviews.push({
            type: 'review',
            featureType: 'review',
            platform: 'thumbtack',
            proId: ctx.proId ?? null,
            proName: s(business.name),
            profileUrl,
            category: ctx.category ?? null,
            city,
            state,
            authorName: author,
            rating: parseNumber(obj(entry.reviewRating)?.ratingValue),
            reviewDate: date,
            text,
            scrapedAt: nowIso(),
        });
    }

    const dates = reviews
        .map((review) => review.reviewDate)
        .filter((value): value is string => Boolean(value))
        .map((value) => new Date(value).getTime())
        .filter((value) => Number.isFinite(value));

    const profile: ProfileData = {
        name: s(business.name),
        description: s(business.description),
        businessType: s(business['@type']),
        city,
        state,
        zipCode: s(address?.postalCode),
        rating: parseNumber(aggregate?.ratingValue),
        reviewCount: parseNumber(aggregate?.reviewCount),
        thumbnailUrl: s(business.image),
        reviews,
    };

    if (!dates.length) return profile;
    return profile;
}

/** Newest published review date from a profile's review rows. */
export function latestReviewDate(reviews: ReviewRecord[]): string | null {
    let best: number | null = null;
    let label: string | null = null;
    for (const review of reviews) {
        if (!review.reviewDate) continue;
        const ts = new Date(review.reviewDate).getTime();
        if (!Number.isFinite(ts)) continue;
        if (best === null || ts > best) {
            best = ts;
            label = review.reviewDate;
        }
    }
    return label;
}

/** Enrich a pro row in place with the detail fields — never a second row. */
export function mergeProfileIntoRecord(record: ProRecord, profile: ProfileData, reviews: ReviewRecord[]): ProRecord {
    const merged: ProRecord = {
        ...record,
        description: profile.description ?? record.description ?? null,
        businessType: profile.businessType ?? record.businessType ?? null,
        city: profile.city ?? record.city ?? null,
        state: profile.state ?? record.state ?? null,
        zipCode: profile.zipCode ?? record.zipCode ?? null,
        rating: profile.rating ?? record.rating ?? null,
        reviewCount: profile.reviewCount ?? record.reviewCount ?? null,
        thumbnailUrl: record.thumbnailUrl ?? profile.thumbnailUrl ?? null,
        publishedReviewCount: reviews.length,
        latestReviewDate: latestReviewDate(reviews),
        detailsFetched: true,
        scrapedAt: nowIso(),
    };

    // `location` always describes the area the pro serves (as listed); the
    // business address lives in city / state / zipCode once it is published.
    if (!merged.location && merged.city && merged.state) merged.location = `${merged.city}, ${merged.state}`;

    return merged;
}

/** Absolute link for any target the user pasted (bare paths allowed). */
export function absoluteUrl(value: string): string {
    const trimmed = value.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `${SITE_ORIGIN}${trimmed.startsWith('/') ? trimmed : `/${trimmed}`}`;
}

export { arr as asArray, obj as asObject };
