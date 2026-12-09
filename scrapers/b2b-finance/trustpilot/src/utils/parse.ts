/**
 * Turn collected pages into clean company / review rows. Pure functions: no
 * network, no logging, and no source payloads are ever attached to a record.
 */
import type { CompanyRecord, ReviewRecord, VerificationInfo } from '../types.js';
import { displayNameFromDomain, profileUrl, toDomain } from './slugs.js';

function clean(value: unknown): string {
    return String(value ?? '')
        .replace(/\s+/g, ' ')
        .replace(/\u00a0/g, ' ')
        .trim();
}

function str(value: unknown): string | null {
    const s = clean(value);
    return s ? s : null;
}

function num(value: unknown): number | null {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function bool(value: unknown): boolean | null {
    return typeof value === 'boolean' ? value : null;
}

/**
 * Pull the embedded structured page object out of a collected page. Quote-aware
 * extraction keeps the JSON intact. Returns null when absent or malformed.
 */
export function extractNextData(html: string): Record<string, unknown> | null {
    const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
    if (!match) return null;
    try {
        const parsed = JSON.parse(match[1]) as Record<string, unknown>;
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}

/** The feature-specific payload of a page. */
export function getPageProps(html: string): Record<string, unknown> | null {
    const nextData = extractNextData(html);
    const props = nextData?.props as Record<string, unknown> | undefined;
    const pageProps = props?.pageProps as Record<string, unknown> | undefined;
    return pageProps && typeof pageProps === 'object' ? pageProps : null;
}

function categoriesFromUnit(unit: Record<string, unknown>): { names: string[]; ids: string[]; primary: string | null } {
    const raw = Array.isArray(unit.categories) ? (unit.categories as Record<string, unknown>[]) : [];
    const names: string[] = [];
    const ids: string[] = [];
    let primary: string | null = null;
    for (const category of raw) {
        const name = str(category.displayName ?? category.name);
        const id = str(category.categoryId ?? category.id);
        if (name && !names.includes(name)) names.push(name);
        if (id && !ids.includes(id)) ids.push(id);
        if ((category.isPrimary === true) && name) primary = name;
    }
    return { names, ids, primary };
}

function verificationFrom(raw: unknown): VerificationInfo | null {
    if (!raw || typeof raw !== 'object') return null;
    const v = raw as Record<string, unknown>;
    return {
        verifiedUserIdentity: bool(v.verifiedUserIdentity) ?? undefined,
        verifiedByGoogle: bool(v.verifiedByGoogle) ?? undefined,
        verifiedPaymentMethod: bool(v.verifiedPaymentMethod) ?? undefined,
        verifiedByPersona: bool(v.verifiedByPersona) ?? undefined,
    };
}

export interface CompanyMeta {
    featureType: 'search' | 'category' | 'scrape_by_url';
    query?: string | null;
    taskIndex?: number | null;
    taskLabel?: string | null;
    categoryId?: string | null;
    position?: number | null;
}

/** Build a company row from a search / category listing card. */
export function companyFromListingUnit(unit: Record<string, unknown>, meta: CompanyMeta): CompanyRecord {
    const domain = str(unit.identifyingName);
    const name = str(unit.displayName) ?? (domain ? displayNameFromDomain(domain) : null);
    const contact = (unit.contact ?? {}) as Record<string, unknown>;
    const location = (unit.location ?? {}) as Record<string, unknown>;
    const categories = categoriesFromUnit(unit);

    return {
        type: 'company',
        featureType: meta.featureType,
        platform: 'trustpilot',
        companyId: str(unit.businessUnitId ?? unit.id),
        name,
        domain,
        profileUrl: domain ? profileUrl(domain) : null,
        website: str(contact.website) ?? (domain ? `https://${domain}` : null),
        email: str(contact.email),
        phone: str(contact.phone),
        address: str(location.address),
        city: str(location.city),
        postalCode: str(location.zipCode),
        country: str(location.country),
        countryCode: null,
        rating: num(unit.trustScore),
        stars: num(unit.stars),
        reviewCount: num(unit.numberOfReviews),
        reviewCountLast12Months: null,
        categories: categories.names,
        categoryIds: categories.ids,
        primaryCategory: categories.primary ?? categories.names[0] ?? null,
        detailsFetched: false,
        searchQuery: meta.query ?? null,
        searchTaskIndex: meta.taskIndex ?? null,
        searchTaskLabel: meta.taskLabel ?? null,
        categoryId: meta.categoryId ?? null,
        position: meta.position ?? null,
        scrapedAt: new Date().toISOString(),
    };
}

/** Merge the full company profile into an existing row (adds, never drops). */
export function companyDetailPatch(unit: Record<string, unknown>): Partial<CompanyRecord> {
    const categories = categoriesFromUnit(unit);
    const breadcrumb = (unit.breadcrumb ?? {}) as Record<string, unknown>;
    const contactInfo = (unit.contactInfo ?? {}) as Record<string, unknown>;
    const activity = (unit.activity ?? {}) as Record<string, unknown>;
    const replyBehavior = (activity.replyBehavior ?? {}) as Record<string, unknown>;
    const verification = verificationFrom(unit.verification ?? activity.verification);

    const patch: Partial<CompanyRecord> = {
        detailsFetched: true,
        companyId: str(unit.id) ?? undefined,
        name: str(unit.displayName) ?? undefined,
        domain: str(unit.identifyingName) ?? undefined,
        website: str(unit.websiteUrl) ?? undefined,
        rating: num(unit.trustScore) ?? undefined,
        stars: num(unit.stars) ?? undefined,
        reviewCount: num(unit.numberOfReviews) ?? undefined,
        reviewCountLast12Months: num(unit.numberOfReviewsLast12Months) ?? undefined,
        profileImageUrl: str(unit.profileImageUrl) ?? undefined,
        countryCode: str(unit.countryCode) ?? undefined,
        isClaimed: bool(unit.isClaimed) ?? undefined,
        isClosed: bool(unit.isClosed) ?? undefined,
        isTemporarilyClosed: bool(unit.isTemporarilyClosed) ?? undefined,
        verification,
        topLevelCategory: str(breadcrumb.topLevelDisplayName) ?? undefined,
        midLevelCategory: str(breadcrumb.midLevelDisplayName) ?? undefined,
        primaryCategory: categories.primary ?? categories.names[0] ?? undefined,
        claimedDate: str(activity.claimedDate) ?? undefined,
        responseRate: num(replyBehavior.replyPercentage) ?? undefined,
        averageDaysToReply: num(replyBehavior.averageDaysToReply) ?? undefined,
    };

    if (categories.names.length) {
        patch.categories = categories.names;
        patch.categoryIds = categories.ids;
    }
    if (contactInfo.phone) patch.phone = str(contactInfo.phone) ?? undefined;
    if (contactInfo.email) patch.email = str(contactInfo.email) ?? undefined;
    if (contactInfo.address) patch.address = str(contactInfo.address) ?? undefined;
    if (contactInfo.city) patch.city = str(contactInfo.city) ?? undefined;
    if (contactInfo.zipCode) patch.postalCode = str(contactInfo.zipCode) ?? undefined;
    if (contactInfo.country) patch.country = str(contactInfo.country) ?? undefined;

    return patch;
}

export interface Pagination {
    currentPage: number;
    totalPages: number;
    totalResults: number;
    pageSize: number;
}

/** Companies + paging from a company-search page payload. */
export function parseSearchPage(
    pageProps: Record<string, unknown>,
    meta: CompanyMeta,
): { companies: CompanyRecord[]; pagination: Pagination | null } {
    const units = Array.isArray(pageProps.businessUnits) ? (pageProps.businessUnits as Record<string, unknown>[]) : [];
    const companies = units.map((unit, index) =>
        companyFromListingUnit(unit, { ...meta, position: meta.position ?? index + 1 }),
    );
    const raw = (pageProps.pagination ?? {}) as Record<string, unknown>;
    const pagination: Pagination | null = pageProps.pagination
        ? {
              currentPage: num(raw.currentPage) ?? 1,
              totalPages: num(raw.totalPages) ?? 1,
              totalResults: num(raw.totalResults) ?? companies.length,
              pageSize: num(raw.pageSize) ?? companies.length,
          }
        : null;
    return { companies, pagination };
}

/** Companies + paging from a category browse page payload. */
export function parseCategoryPage(
    pageProps: Record<string, unknown>,
    meta: CompanyMeta,
): { companies: CompanyRecord[]; pagination: Pagination | null } {
    const box = (pageProps.businessUnits ?? {}) as Record<string, unknown>;
    const units = Array.isArray(box.businesses) ? (box.businesses as Record<string, unknown>[]) : [];
    const companies = units.map((unit, index) =>
        companyFromListingUnit(unit, { ...meta, position: meta.position ?? index + 1 }),
    );
    const totalPages = num(box.totalPages);
    const pagination: Pagination | null = totalPages
        ? {
              currentPage: num(pageProps.page) ?? 1,
              totalPages: Math.max(1, totalPages),
              totalResults: num(box.totalHits) ?? companies.length,
              pageSize: num(box.perPage) ?? companies.length,
          }
        : null;
    return { companies, pagination };
}

/** The full company profile object from a company page payload. */
export function companyUnitFromPage(pageProps: Record<string, unknown>): Record<string, unknown> | null {
    const unit = pageProps.businessUnit;
    return unit && typeof unit === 'object' ? (unit as Record<string, unknown>) : null;
}

export interface ReviewMeta {
    companyId?: string | null;
    companyName?: string | null;
    companyDomain?: string | null;
    companyUrl?: string | null;
}

/** Review rows from a company page payload. */
export function parseReviewPage(pageProps: Record<string, unknown>, meta: ReviewMeta): ReviewRecord[] {
    const units = Array.isArray(pageProps.reviews) ? (pageProps.reviews as Record<string, unknown>[]) : [];
    const out: ReviewRecord[] = [];

    for (const entry of units) {
        if (!entry || typeof entry !== 'object') continue;
        const dates = (entry.dates ?? {}) as Record<string, unknown>;
        const consumer = (entry.consumer ?? {}) as Record<string, unknown>;
        const labels = (entry.labels ?? {}) as Record<string, unknown>;
        const verification = (labels.verification ?? {}) as Record<string, unknown>;
        const reply = (entry.reply ?? {}) as Record<string, unknown>;

        out.push({
            type: 'review',
            featureType: 'reviews',
            platform: 'trustpilot',
            reviewId: str(entry.id),
            companyId: meta.companyId ?? null,
            companyName: meta.companyName ?? null,
            companyDomain: meta.companyDomain ?? null,
            companyUrl: meta.companyUrl ?? null,
            rating: num(entry.rating),
            title: str(entry.title),
            text: str(entry.text),
            language: str(entry.language),
            author: str(consumer.displayName),
            authorId: str(consumer.id),
            authorReviewCount: num(consumer.numberOfReviews),
            authorCountryCode: str(consumer.countryCode),
            date: str(dates.publishedDate),
            experiencedDate: str(dates.experiencedDate),
            likes: num(entry.likes),
            source: str(entry.source),
            verified: bool(verification.isVerified),
            replyText: str(reply.message ?? reply.text),
            replyDate: str(reply.publishedDate ?? reply.createdAt),
            scrapedAt: new Date().toISOString(),
        });
    }

    return out;
}

/** Domain identifier for a company page (used to link reviews to a company). */
export function domainFor(pageProps: Record<string, unknown>, fallbackUrl: string): string | null {
    const unit = companyUnitFromPage(pageProps);
    const domain = unit ? str(unit.identifyingName) : null;
    return domain ?? toDomain(fallbackUrl);
}

export { clean as cleanText };
