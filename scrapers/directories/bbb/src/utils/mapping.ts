import type { BusinessRecord, ReviewItem } from '../types.js';

export function nowIso(): string {
    return new Date().toISOString();
}

export function s(v: unknown): string | null {
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    return null;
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

function strArr(v: unknown): string[] {
    return arr(v)
        .map((x) => s(typeof x === 'object' ? obj(x)?.name ?? obj(x)?.title : x))
        .filter((x): x is string => !!x);
}

/** Normalize a possibly-relative directory URL to an absolute one. */
export function absoluteUrl(href: string | null): string {
    if (!href) return '';
    if (/^https?:\/\//i.test(href)) return href;
    return `https://www.bbb.org${href.startsWith('/') ? '' : '/'}${href}`;
}

/** BBB publishes directory emails with light obfuscation; decode them cleanly. */
export function decodeBbbEmail(raw: unknown): string | null {
    const v = s(raw);
    if (!v) return null;
    const cleaned = v
        .replace(/!~[^!]*!/g, '')
        .replace(/__at__/gi, '@')
        .replace(/__dot__/gi, '.')
        .replace(/__plus__/gi, '+')
        .replace(/__dash__/gi, '-')
        .replace(/__underscore__/gi, '_')
        .trim();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned) ? cleaned : null;
}

function firstPhone(v: unknown): { phone: string | null; phones: string[] } {
    if (Array.isArray(v)) {
        const phones = v.map((x) => s(x)).filter((x): x is string => !!x);
        return { phone: phones[0] ?? null, phones };
    }
    const single = s(v);
    return { phone: single, phones: single ? [single] : [] };
}

function baseRecord(featureType: BusinessRecord['featureType']): BusinessRecord {
    return {
        featureType,
        scrapedAt: nowIso(),
        url: '',
        businessId: null,
        bbbId: null,
        bbbName: null,
        name: null,
        alternateNames: [],
        phone: null,
        phoneNumbers: [],
        website: null,
        websites: [],
        email: null,
        emails: [],
        socials: {},
        street: null,
        addressLine2: null,
        city: null,
        state: null,
        postalCode: null,
        country: null,
        formattedAddress: null,
        latitude: null,
        longitude: null,
        category: null,
        categories: [],
        tobId: null,
        rating: null,
        accredited: null,
        accreditationStatus: null,
        accreditedSince: null,
        yearsInBusiness: null,
        outOfBusiness: null,
        reviewsTotal: null,
        averageRating: null,
        complaintsTotal: null,
        complaintsClosedPast3Years: null,
        complaintsClosedPast12Months: null,
        description: null,
        typeOfEntity: null,
        bbbFileOpened: null,
        businessStart: null,
        incorporated: null,
        managementContacts: [],
        logoUrl: null,
        source: 'search',
        searchKeyword: null,
        searchLocation: null,
        searchTaskIndex: null,
        searchTaskLabel: null,
        position: null,
        detailsFetched: false,
    };
}

export interface SearchMapContext {
    keyword: string;
    location: string;
    taskIndex: number;
    taskLabel: string;
}

/** Fast search card — the fields the search results already carry. */
export function mapSearchResult(item: Record<string, unknown>, position: number, ctx: SearchMapContext): BusinessRecord {
    const rec = baseRecord('business_search');
    const { phone, phones } = firstPhone(item.phone);
    const reportUrl = s(item.reportUrl);
    const accredited = item.bbbMember === true ? true : item.accreditationStatus ? null : item.bbbMember === false ? false : null;

    rec.url = absoluteUrl(reportUrl);
    rec.businessId = s(item.businessId);
    rec.bbbId = s(item.bbbId);
    rec.bbbName = s(item.bbbName);
    rec.name = s(item.businessName);
    rec.phone = phone;
    rec.phoneNumbers = phones;
    rec.street = s(item.address);
    rec.city = s(item.city);
    rec.state = s(item.state);
    rec.postalCode = s(item.postalcode);
    rec.country = null;
    rec.formattedAddress = [s(item.address), s(item.city), s(item.state), s(item.postalcode)].filter(Boolean).join(', ') || null;
    rec.category = s(item.tobText);
    rec.categories = strArr(item.categories);
    rec.tobId = s(item.tobId);
    rec.rating = s(item.rating);
    rec.accredited = accredited;
    rec.accreditationStatus = s(item.accreditationStatus);
    rec.outOfBusiness = item.outOfBusinessStatus ? true : null;
    rec.logoUrl = s(item.logoUri);
    rec.description = s(item.serviceArea) ? stripHtml(String(item.serviceArea)).slice(0, 500) : null;
    rec.source = 'search';
    rec.searchKeyword = ctx.keyword;
    rec.searchLocation = ctx.location;
    rec.searchTaskIndex = ctx.taskIndex;
    rec.searchTaskLabel = ctx.taskLabel;
    rec.position = position;
    return rec;
}

export function stripHtml(input: string): string {
    return input
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&nbsp;/g, ' ')
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Full business profile — the complete record for the same business. */
export function mapProfile(profile: Record<string, unknown>): BusinessRecord {
    const rec = baseRecord('business_details');
    rec.source = 'profile';

    const names = obj(profile.names);
    const urls = obj(profile.urls);
    const contact = obj(profile.contactInformation);
    const location = obj(profile.location);
    const postal = obj(location?.postalAddress);
    const categories = obj(profile.categories);
    const accreditation = obj(profile.accreditationInformation);
    const summary = obj(profile.reviewsComplaintsSummary);
    const org = obj(profile.orgDetails);
    const dates = obj(profile.dates);
    const rating = obj(profile.rating);
    const typeOfEntity = obj(org?.typeOfEntity);
    const localBbb = obj(profile.localBbbData);

    rec.url = absoluteUrl(s(urls?.profile));
    rec.businessId = s(profile.businessId);
    rec.bbbId = s(profile.bbbId);
    rec.bbbName = s(localBbb?.name);
    rec.name = s(names?.primary) ?? s(profile.businessName);
    rec.alternateNames = strArr(names?.altBusinessNames);

    const { phone, phones } = firstPhone(contact?.phoneNumber);
    const additionalPhones = arr(contact?.additionalPhoneNumbers)
        .map((p) => s(obj(p)?.value ?? p))
        .filter((p): p is string => !!p);
    rec.phone = phone ?? additionalPhones[0] ?? null;
    rec.phoneNumbers = [...new Set([...phones, ...additionalPhones])];

    rec.website = s(urls?.primary);
    rec.websites = [
        ...new Set(
            [s(urls?.primary), ...strArr(contact?.additionalWebsiteAddresses)].filter((x): x is string => !!x),
        ),
    ];

    const primaryEmail = decodeBbbEmail(contact?.emailAddress);
    const additionalEmails = arr(contact?.additionalEmailAddresses)
        .map((e) => decodeBbbEmail(obj(e)?.value ?? e))
        .filter((e): e is string => !!e);
    rec.email = primaryEmail;
    rec.emails = [...new Set([...(primaryEmail ? [primaryEmail] : []), ...additionalEmails])];

    const socials: Record<string, string> = {};
    for (const sm of arr(obj(profile.display)?.socialMediaList)) {
        const o = obj(sm);
        const name = s(o?.name)?.toLowerCase();
        const url = s(o?.url);
        if (name && url) socials[name] = url;
    }
    rec.socials = socials;

    rec.street = s(postal?.addressLine1);
    rec.addressLine2 = s(postal?.addressLine2);
    rec.city = s(postal?.city);
    rec.state = s(postal?.stateCode);
    rec.postalCode = s(postal?.zipCode);
    rec.country = location?.countryCode != null ? String(location.countryCode) : null;
    rec.formattedAddress = s(location?.formattedAddress);
    rec.latitude = parseNumber(location?.latitude);
    rec.longitude = parseNumber(location?.longitude);

    rec.category = s(categories?.primaryCategoryName);
    rec.categories = strArr(categories?.links);
    rec.tobId = s(categories?.primaryTobId);

    rec.rating = s(rating?.bbbRating);
    rec.accredited = accreditation?.isAccredited === true ? true : accreditation ? false : null;
    rec.accreditationStatus = accreditation?.status != null ? String(accreditation.status) : null;
    rec.accreditedSince = s(dates?.accredited);
    rec.yearsInBusiness = parseNumber(org?.yearsInBusiness);
    rec.outOfBusiness = org?.isOutOfBusiness === true;

    rec.reviewsTotal = parseNumber(summary?.reviewsTotal);
    rec.averageRating = parseNumber(summary?.averageOfReviewStarRatings);
    rec.complaintsTotal = parseNumber(summary?.complaintsTotal);
    rec.complaintsClosedPast3Years = parseNumber(summary?.totalClosedComplaintsPastThreeYears);
    rec.complaintsClosedPast12Months = parseNumber(summary?.totalClosedComplaintsPastTwelveMonths);

    rec.description = org?.organizationDescription ? stripHtml(String(org.organizationDescription)) : null;
    rec.typeOfEntity = s(typeOfEntity?.name);
    rec.bbbFileOpened = s(dates?.bbbFileOpened);
    rec.businessStart = s(dates?.businessStart);
    rec.incorporated = s(dates?.incorporated);
    rec.managementContacts = arr(contact?.contacts)
        .map((c) => {
            const o = obj(c);
            const n = obj(o?.name);
            const full = [s(n?.prefix), s(n?.first), s(n?.last), s(n?.suffix)].filter(Boolean).join(' ');
            const title = s(o?.title);
            return title ? `${full}${full ? ', ' : ''}${title}` : full;
        })
        .filter((x) => !!x);
    rec.logoUrl = s(obj(profile.media)?.logoUrl);

    rec.detailsFetched = true;
    return rec;
}

/** Merge a full profile into a search row — same row, no duplicates, nothing dropped. */
export function mergeProfileIntoSearch(base: BusinessRecord, profile: BusinessRecord): BusinessRecord {
    const merged: BusinessRecord = { ...base, detailsFetched: true };
    for (const [key, value] of Object.entries(profile)) {
        if (key === 'featureType' || key === 'source' || key === 'scrapedAt') continue;
        const existing = (base as Record<string, unknown>)[key];
        const isEmpty =
            existing === null ||
            existing === undefined ||
            existing === '' ||
            (Array.isArray(existing) && existing.length === 0) ||
            (typeof existing === 'object' && !Array.isArray(existing) && Object.keys(existing as object).length === 0);
        if (isEmpty && value !== null && value !== undefined && !(Array.isArray(value) && value.length === 0)) {
            (merged as Record<string, unknown>)[key] = value;
        }
    }
    return merged;
}

export function mapLatestReviews(profile: Record<string, unknown>, max: number): ReviewItem[] {
    const list = arr(profile.latestReviews);
    const out: ReviewItem[] = [];
    for (const entry of list) {
        if (out.length >= max) break;
        const o = obj(entry);
        if (!o) continue;
        const reviewer = obj(o.reviewer) ?? obj(o.customer) ?? obj(o.author);
        out.push({
            reviewerName:
                s(o.displayName) ?? s(reviewer?.displayName) ?? s(reviewer?.name) ?? s(o.reviewerName),
            rating: parseNumber(o.rating ?? o.starRating ?? o.reviewStarRating),
            date: s(o.date) ?? s(o.reviewDate) ?? s(o.createdDate),
            text:
                s(o.previewText) ?? s(o.text) ?? s(o.reviewText) ?? s(o.comment) ?? s(o.reviewBody),
        });
    }
    return out;
}
