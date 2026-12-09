/**
 * Record construction helpers. Keeps the published row shape in one place so
 * every feature emits identical fields, and makes enrichment strictly additive:
 * a company is exported with whatever the result card already carries, and
 * enrichment only ever adds to that row.
 */
import type {
    CompanyDetailsRecord,
    CompanyFields,
    CompanyRecord,
    NormalizedSearchTask,
    UrlScrapeRecord,
} from '../types.js';
import type { CompanyCard, CompanyProfile as Profile } from './parse.js';
import type { WebsiteContactResult } from './websiteContact.js';

/** Every field a company row can carry, at its empty default. */
export function emptyCompanyFields(): CompanyFields {
    return {
        name: '',
        companyId: null,
        companyUrl: null,
        country: null,
        countryCode: null,
        city: null,
        street: null,
        postalCode: null,
        location: null,
        geo: null,
        phone: null,
        phones: [],
        website: null,
        emails: [],
        socials: {},
        supplierTypes: [],
        distributionArea: null,
        foundingYear: null,
        employeeCount: null,
        categories: [],
        products: [],
        productCount: null,
        description: null,
        logoUrl: null,
        imageUrl: null,
        hasWebsite: false,
        leadDetails: false,
        detailsFetched: false,
        scrapedAt: new Date().toISOString(),
    };
}

/** Joined, CRM-ready address from its parts. */
function joinLocation(
    street: string | null,
    city: string | null,
    country: string | null,
    postal: string | null,
): string | null {
    const joined = [street, city, postal, country].filter(Boolean).join(', ');
    return joined || null;
}

/** One search row from a result card, before any enrichment. */
export function buildSearchRecord(
    card: CompanyCard,
    task: NormalizedSearchTask,
    position: number,
    totalAvailable: number | null,
): CompanyRecord {
    return {
        ...emptyCompanyFields(),
        featureType: 'search',
        name: card.name,
        companyId: card.companyId,
        companyUrl: card.companyUrl,
        country: card.country,
        countryCode: card.countryCode,
        city: card.city,
        location: joinLocation(null, card.city, card.country, null),
        supplierTypes: [...card.supplierTypes],
        distributionArea: card.distributionArea,
        foundingYear: card.foundingYear,
        employeeCount: card.employeeCount,
        categories: [],
        products: [...card.products],
        productCount: card.productCount,
        description: card.description,
        logoUrl: card.logoUrl,
        searchTerm: task.what,
        searchCountry: task.country,
        searchTaskIndex: task.taskIndex,
        searchTaskLabel: task.label,
        position,
        totalAvailable,
    };
}

/** Add a full company profile to a row, in place. Never removes a value. */
export function applyProfile(record: CompanyFields, profile: Profile, maxProducts: number): void {
    record.name = profile.name && profile.name !== 'Unknown' ? profile.name : record.name || profile.name;
    record.companyId ??= profile.companyId;
    record.companyUrl ??= profile.companyUrl;
    record.country = profile.country ?? record.country;
    record.countryCode = profile.countryCode ?? record.countryCode;
    record.city = profile.city ?? record.city;
    record.street = profile.street ?? record.street;
    record.postalCode = profile.postalCode ?? record.postalCode;
    record.location = joinLocation(record.street, record.city, record.country, record.postalCode) ?? record.location;
    record.geo = profile.geo ?? record.geo;
    record.phone = profile.phone ?? record.phone;
    record.phones = [...new Set([...(record.phones ?? []), ...(profile.phones ?? [])].filter(Boolean))].slice(0, 5);
    record.website = profile.website ?? record.website;
    record.hasWebsite = Boolean(record.website);
    record.socials = { ...profile.socials, ...record.socials };
    record.supplierTypes = profile.supplierTypes.length ? profile.supplierTypes : record.supplierTypes;
    record.distributionArea = profile.distributionArea ?? record.distributionArea;
    record.foundingYear = profile.foundingYear ?? record.foundingYear;
    record.employeeCount = profile.employeeCount ?? record.employeeCount;
    record.categories = profile.categories.length ? profile.categories : record.categories;
    record.products = profile.products.length ? profile.products.slice(0, maxProducts) : record.products;
    record.productCount = profile.productCount ?? record.productCount;
    record.description = record.description ?? profile.description;
    record.logoUrl = profile.logoUrl ?? record.logoUrl;
    record.imageUrl = profile.imageUrl ?? record.imageUrl;
    record.detailsFetched = true;
}

/** Fold in contacts read from the company's own website. Never overwrites. */
export function applyWebsiteContacts(
    record: CompanyFields,
    contacts: WebsiteContactResult | null,
    websiteHint?: string | null,
): void {
    const hint = websiteHint?.trim();
    if (hint && !record.website) {
        record.website = hint;
        record.hasWebsite = true;
    }
    if (!contacts) return;

    if (contacts.emails.length) {
        record.emails = [...new Set([...(record.emails ?? []), ...contacts.emails])].slice(0, 5);
    }
    if (contacts.phones.length && !record.phone) {
        record.phone = contacts.phones[0];
    }
    if (contacts.phones.length) {
        record.phones = [...new Set([...(record.phones ?? []), ...contacts.phones])].slice(0, 5);
    }
    for (const [platform, value] of Object.entries(contacts.socials ?? {})) {
        if (value && !record.socials[platform]) record.socials[platform] = value;
    }
    record.leadDetails = true;
}

/** One row for a company requested by link or id. */
export function buildCompanyDetailsRecord(
    request: string,
    profile: Profile,
    maxProducts: number,
    fallbackUrl: string,
): CompanyDetailsRecord {
    const record: CompanyDetailsRecord = {
        ...emptyCompanyFields(),
        featureType: 'company_details',
        requested: request,
        found: profile.name !== 'Unknown',
    };
    applyProfile(record, profile, maxProducts);
    record.companyUrl ??= fallbackUrl;
    record.detailsFetched = true;
    return record;
}

/** One row collected directly from a pasted link. */
export function buildUrlScrapeRecord(
    url: string,
    pageType: 'company' | 'search',
    cardOrProfile: CompanyCard | Profile,
    maxProducts: number,
): UrlScrapeRecord {
    const record: UrlScrapeRecord = {
        ...emptyCompanyFields(),
        featureType: 'scrape_by_url',
        url,
        pageType,
        data: {},
    };

    const isProfile = 'street' in cardOrProfile;

    record.name = cardOrProfile.name;
    record.companyId = cardOrProfile.companyId;
    record.companyUrl = cardOrProfile.companyUrl ?? url;
    record.country = cardOrProfile.country;
    record.countryCode = cardOrProfile.countryCode;
    record.city = cardOrProfile.city;
    record.supplierTypes = [...cardOrProfile.supplierTypes];
    record.distributionArea = cardOrProfile.distributionArea;
    record.foundingYear = cardOrProfile.foundingYear;
    record.employeeCount = cardOrProfile.employeeCount;
    record.description = cardOrProfile.description;
    record.logoUrl = cardOrProfile.logoUrl;
    record.products = [...cardOrProfile.products].slice(0, maxProducts);
    record.productCount = cardOrProfile.productCount;

    if (isProfile) {
        const profile = cardOrProfile as Profile;
        record.street = profile.street;
        record.postalCode = profile.postalCode;
        record.location = joinLocation(profile.street, profile.city, profile.country, profile.postalCode);
        record.geo = profile.geo;
        record.phone = profile.phone;
        record.phones = [...profile.phones];
        record.website = profile.website;
        record.hasWebsite = Boolean(profile.website);
        record.socials = { ...profile.socials };
        record.categories = [...profile.categories];
        record.imageUrl = profile.imageUrl;
        record.detailsFetched = true;
    } else {
        record.location = joinLocation(null, record.city, record.country, null);
    }

    return record;
}
