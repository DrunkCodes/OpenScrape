/**
 * Raw upstream shape → dataset records.
 *
 * Everything is defensive: a field is only taken when its type checks out, and
 * every helper falls back to null (never throws) so one odd row can never take
 * down a run.
 */

import type { ProductRecord, ReviewRecord } from '../types.js';

export function nowIso(): string {
    return new Date().toISOString();
}

export function s(value: unknown): string | null {
    if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed ? trimmed : null;
    }
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return null;
}

export function parseNumber(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    const n = Number.parseFloat(String(value).replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
}

export function parseBoolean(value: unknown): boolean | null {
    if (typeof value === 'boolean') return value;
    const raw = String(value ?? '').trim().toLowerCase();
    if (['true', 'yes', 'included', 'available'].includes(raw)) return true;
    if (['false', 'no', 'not included', 'unavailable'].includes(raw)) return false;
    return null;
}

/** "4.7 out of 5 stars" / "4.7" / "92%" → a normalised 0–5 score. */
export function parseRating(value: unknown): number | null {
    const n = parseNumber(value);
    if (n === null) return null;
    if (n > 5 && n <= 100) return Math.round((n / 20) * 100) / 100;
    return Math.round(n * 100) / 100;
}

export function parseCount(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
    const raw = s(value);
    if (!raw) return null;
    const cleaned = raw.replace(/,/g, '');
    const n = Number.parseFloat(cleaned.replace(/[^0-9.]/g, ''));
    if (!Number.isFinite(n)) return null;
    const millions = /m/i.test(cleaned) ? 1_000_000 : 0;
    const thousands = /k/i.test(cleaned) ? 1_000 : 0;
    return Math.trunc(n * (millions || thousands || 1));
}

export function asStringList(value: unknown): string[] {
    if (Array.isArray(value)) {
        return [...new Set(value.map((v) => s(v)).filter((v): v is string => v !== null))];
    }
    const single = s(value);
    return single ? [single] : [];
}

export const G2_BASE = 'https://www.g2.com';

export function productUrl(slug: string | null): string {
    return slug ? `${G2_BASE}/products/${slug}` : `${G2_BASE}/`;
}

/** Accepts a slug or any G2 product URL and returns the slug. */
export function slugFromProductRef(ref: string): string | null {
    const trimmed = ref.trim();
    if (!trimmed) return null;
    if (/^https?:\/\//i.test(trimmed)) {
        const match = trimmed.match(/\/products\/([^/?#]+)/i);
        return match?.[1] ?? null;
    }
    return trimmed.replace(/^\/+|\/+$/g, '').split('/')[0] || null;
}

/** Accepts a slug or any G2 category URL and returns the slug. */
export function slugFromCategoryRef(ref: string): string | null {
    const trimmed = ref.trim();
    if (!trimmed) return null;
    if (/^https?:\/\//i.test(trimmed)) {
        const match = trimmed.match(/\/categories\/([^/?#]+)/i);
        return match?.[1] ?? null;
    }
    return trimmed.replace(/^\/+|\/+$/g, '').split('/')[0] || null;
}

export function slugify(value: string): string {
    return value
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

function normalizeWebsite(value: string): string {
    const trimmed = value.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `https://${trimmed.replace(/^\/+/, '')}`;
}

function emptyProduct(featureType: ProductRecord['featureType']): ProductRecord {
    return {
        featureType,
        scrapedAt: nowIso(),
        url: `${G2_BASE}/`,
        product_id: null,
        product_slug: null,
        product_url: `${G2_BASE}/`,
        product_name: null,
        tagline: null,
        description: null,
        vendor_name: null,
        website: null,
        company_name: null,
        company_size: null,
        headquarters: null,
        founded: null,
        category: null,
        category_url: null,
        categories: [],
        subcategory: null,
        rating: null,
        star_rating: null,
        review_count: null,
        pricing_model: null,
        starting_price: null,
        free_trial: null,
        has_free_version: null,
        alternatives: [],
        alternative_urls: [],
        details_fetched: false,
        image_url: null,
    };
}

/**
 * Build a product row from whatever structured payload we managed to read
 * (embedded page state, structured data, or the visible card).
 */
export function mapProduct(
    raw: Record<string, unknown>,
    featureType: ProductRecord['featureType'],
    context: { slug?: string | null; position?: number | null; query?: string | null; taskIndex?: number | null } = {},
): ProductRecord {
    const slug = s(raw.slug) ?? s(raw.product_slug) ?? context.slug ?? null;
    const record = emptyProduct(featureType);

    const website = s(raw.website) ?? s(raw.vendor_url) ?? s(raw.url_website);
    const categoryRaw = s(raw.category) ?? s(raw.primary_category) ?? s(raw.category_name);

    record.product_slug = slug;
    record.product_id = s(raw.id) ?? s(raw.product_id) ?? slug;
    record.product_url = s(raw.product_url) ?? (slug ? productUrl(slug) : s(raw.url) ?? `${G2_BASE}/`);
    record.url = record.product_url;
    record.product_name = s(raw.product_name) ?? s(raw.name) ?? s(raw.title);
    record.tagline = s(raw.tagline) ?? s(raw.short_description) ?? s(raw.subtitle);
    record.description = s(raw.description) ?? s(raw.long_description) ?? s(raw.body);

    record.vendor_name = s(raw.vendor_name) ?? s(raw.vendor) ?? s(raw.company_name) ?? s(raw.owner);
    record.company_name = record.vendor_name;
    record.website = website ? normalizeWebsite(website) : null;
    record.company_size = s(raw.company_size) ?? s(raw.employee_count) ?? s(raw.organization_size);
    record.headquarters = s(raw.headquarters) ?? s(raw.location) ?? s(raw.address);
    record.founded = s(raw.founded) ?? s(raw.year_founded);

    record.category = categoryRaw;
    record.category_url = categoryRaw ? `${G2_BASE}/categories/${slugify(categoryRaw)}` : null;
    record.categories = asStringList(raw.categories ?? raw.category_list);
    record.subcategory = s(raw.subcategory);

    const rating = parseRating(raw.rating ?? raw.stars ?? raw.average_rating ?? raw.rating_value);
    record.rating = rating;
    record.star_rating = rating;
    record.review_count = parseCount(raw.review_count ?? raw.reviews_count ?? raw.num_reviews ?? raw.reviewCount);

    record.pricing_model = s(raw.pricing_model) ?? s(raw.pricing);
    record.starting_price = parseNumber(raw.starting_price ?? raw.price ?? raw.lowest_price);
    record.free_trial = parseBoolean(raw.free_trial ?? raw.has_free_trial);
    record.has_free_version = parseBoolean(raw.has_free_version ?? raw.free_version);

    record.alternatives = asStringList(raw.alternatives ?? raw.competitors ?? raw.alternative_names);
    record.alternative_urls = asStringList(raw.alternative_urls ?? raw.competitor_urls);
    record.image_url = s(raw.image) ?? s(raw.image_url) ?? s(raw.logo);

    record.details_fetched = raw.details_fetched === true;
    if (context.position != null) record.position = context.position;
    if (context.query != null) record.search_query = context.query;
    if (context.taskIndex != null) record.search_task_index = context.taskIndex;

    return record;
}

/** Merge a detail payload into an existing row — enrich in place, never a second row. */
export function mergeProductDetails(target: ProductRecord, detail: Record<string, unknown>): ProductRecord {
    const enriched = mapProduct(detail, target.featureType, {
        slug: target.product_slug,
        position: target.position ?? null,
        query: target.search_query ?? null,
        taskIndex: target.search_task_index ?? null,
    });

    const merged: ProductRecord = { ...target };
    const skip = new Set<keyof ProductRecord>([
        'featureType',
        'scrapedAt',
        'position',
        'search_query',
        'search_task_index',
        'product_slug',
        'product_id',
    ]);

    for (const [key, value] of Object.entries(enriched)) {
        const field = key as keyof ProductRecord;
        if (skip.has(field)) continue;
        const isEmpty =
            value === null ||
            value === '' ||
            (Array.isArray(value) && value.length === 0) ||
            (value === false && target[field] === null);
        if (!isEmpty) {
            (merged as unknown as Record<string, unknown>)[field] = value;
        }
    }

    // Carry through search provenance that enrichment does not know about.
    merged.search_query = target.search_query;
    merged.search_task_index = target.search_task_index;
    merged.position = target.position;
    merged.featureType = target.featureType;
    merged.details_fetched = true;
    merged.scrapedAt = nowIso();
    return merged;
}

export function mapReview(
    raw: Record<string, unknown>,
    context: { slug?: string | null; productName?: string | null; position?: number | null } = {},
): ReviewRecord {
    const slug = s(raw.product_slug) ?? context.slug ?? null;
    const productName = s(raw.product_name) ?? context.productName ?? null;
    const url = s(raw.url) ?? (slug ? `${productUrl(slug)}/reviews` : `${G2_BASE}/`);

    return {
        featureType: 'reviews',
        scrapedAt: nowIso(),
        url,
        review_id: s(raw.review_id) ?? s(raw.id) ?? s(raw.uuid),
        product_slug: slug,
        product_name: productName,
        product_url: slug ? productUrl(slug) : null,
        rating: parseRating(raw.rating ?? raw.stars ?? raw.rating_value),
        title: s(raw.title) ?? s(raw.review_title) ?? s(raw.headline),
        body: s(raw.body) ?? s(raw.content) ?? s(raw.text) ?? s(raw.review_body),
        author: s(raw.author) ?? s(raw.user_name) ?? s(raw.reviewer_name) ?? s(raw.username),
        author_title: s(raw.author_title) ?? s(raw.job_title) ?? s(raw.role),
        company_size: s(raw.company_size) ?? s(raw.company),
        industry: s(raw.industry) ?? s(raw.industry_name),
        date: s(raw.date) ?? s(raw.published_at) ?? s(raw.created_at) ?? s(raw.review_date),
        verified: parseBoolean(raw.verified ?? raw.verified_reviewer),
        helpful_count: parseCount(raw.helpful_count ?? raw.votes ?? raw.likes),
        position: context.position ?? null,
    };
}


