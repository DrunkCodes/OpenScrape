import type {
    CategorySearchRecord, CategoryDetailsRecord, ReviewRecord, UrlScrapeRecord,
} from '../types.js';

export function nowIso(): string { return new Date().toISOString(); }

export function parseNumber(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const n = Number.parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
}

export function s(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ') : null;
}

export interface SearchHit {
    title: string | null;
    page_url: string;
    page_type: string | null;
    category: string | null;
    product_name: string | null;
    excerpt: string | null;
    image_url: string | null;
}

export function mapSearchHit(hit: SearchHit, keyword: string, position: number): CategorySearchRecord {
    return {
        featureType: 'category_search',
        scrapedAt: nowIso(),
        url: hit.page_url,
        keyword,
        title: hit.title,
        page_url: hit.page_url,
        page_type: hit.page_type,
        category: hit.category,
        product_name: hit.product_name,
        excerpt: hit.excerpt,
        score: null,
        image_url: hit.image_url,
        sections: [],
        published_at: null,
        updated_at: null,
        position,
        detailsFetched: false,
    };
}

export interface TopPick {
    product_name: string | null;
    tagline: string | null;
    score: number | null;
    score_label: string | null;
    vendor_url: string | null;
    image_url: string | null;
}

export function mapTopPick(
    pick: TopPick,
    category: string | null,
    categoryUrl: string,
    position: number,
): CategoryDetailsRecord {
    return {
        featureType: 'category_details',
        scrapedAt: nowIso(),
        url: categoryUrl,
        category,
        category_url: categoryUrl,
        product_name: pick.product_name,
        tagline: pick.tagline,
        score: pick.score,
        score_label: pick.score_label,
        vendor_url: pick.vendor_url,
        image_url: pick.image_url,
        position,
    };
}

export interface PageDetail {
    page_url: string;
    page_type: string | null;
    category: string | null;
    product_name: string | null;
    title: string | null;
    excerpt: string | null;
    sections: string[];
    published_at: string | null;
    updated_at: string | null;
    image_url: string | null;
    content_snippet: string | null;
}

export function mapPageDetail(detail: PageDetail): ReviewRecord {
    return {
        featureType: 'review',
        scrapedAt: nowIso(),
        url: detail.page_url,
        category: detail.category,
        product_name: detail.product_name,
        title: detail.title,
        excerpt: detail.excerpt,
        sections: detail.sections,
        published_at: detail.published_at,
        updated_at: detail.updated_at,
        image_url: detail.image_url,
        content_snippet: detail.content_snippet,
    };
}

export function enrichSearchRow(base: CategorySearchRecord, detail: PageDetail): CategorySearchRecord {
    return {
        ...base,
        product_name: detail.product_name ?? base.product_name,
        title: detail.title ?? base.title,
        excerpt: detail.excerpt ?? base.excerpt,
        image_url: detail.image_url ?? base.image_url,
        sections: detail.sections.length ? detail.sections : base.sections,
        published_at: detail.published_at ?? base.published_at,
        updated_at: detail.updated_at ?? base.updated_at,
        detailsFetched: true,
    };
}

export function mapUrlScrape(detail: PageDetail, pageType: string): UrlScrapeRecord {
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url: detail.page_url,
        pageType,
        title: detail.title,
        product_name: detail.product_name,
        data: { ...(detail as unknown as Record<string, unknown>) },
    };
}
