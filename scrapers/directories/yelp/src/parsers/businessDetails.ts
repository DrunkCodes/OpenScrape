import { load, type CheerioAPI } from 'cheerio';
import type {
    AddressObject,
    HourEntry,
    PartialBusinessProfile,
    RatingDistribution,
    SocialLink,
} from '../types.js';
import {
    decodeHtmlEntities,
    normalizePhoneE164,
    parseEncBizId,
    parsePhone,
    parseRating,
    parseReviewCount,
    truncateText,
} from '../utils/parsing.js';
import { isExternalWebsiteUrl } from '../utils/websiteUrl.js';

export interface BusinessDetailsExtras {
    hours: HourEntry[];
    isOpenNow: boolean | null;
    amenities: string[];
    serviceArea: string[] | null;
    paymentMethods: string[] | null;
    socialLinks: SocialLink[];
    ratingDistribution: RatingDistribution | null;
    yearEstablished: number | null;
    yearsInBusiness: number | null;
    photoUrls: string[];
    logoUrl: string | null;
    menuUrl: string | null;
    menuItems: Array<{ name: string; price: string | null; description: string | null }> | null;
    platformAttributes: Record<string, unknown>;
    ownerName: string | null;
    bookingUrl: string | null;
}

export type ParsedBusinessDetails = PartialBusinessProfile & BusinessDetailsExtras;

const BUSINESS_JSONLD_TYPES = new Set([
    'LocalBusiness',
    'Restaurant',
    'Store',
    'Organization',
    'FoodEstablishment',
    'ProfessionalService',
]);

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function emptyExtras(): BusinessDetailsExtras {
    return {
        hours: [],
        isOpenNow: null,
        amenities: [],
        serviceArea: null,
        paymentMethods: null,
        socialLinks: [],
        ratingDistribution: null,
        yearEstablished: null,
        yearsInBusiness: null,
        photoUrls: [],
        logoUrl: null,
        menuUrl: null,
        menuItems: null,
        platformAttributes: {},
        ownerName: null,
        bookingUrl: null,
    };
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function asArray<T = unknown>(value: unknown): T[] {
    return Array.isArray(value) ? (value as T[]) : [];
}

function pickString(...values: unknown[]): string | null {
    for (const value of values) {
        if (typeof value === 'string' && value.trim()) return value.trim();
        if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    }
    return null;
}

function pickNumber(...values: unknown[]): number | null {
    for (const value of values) {
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        if (typeof value === 'string' && value.trim()) {
            const parsed = parseFloat(value.replace(/,/g, ''));
            if (Number.isFinite(parsed)) return parsed;
        }
    }
    return null;
}

function parseAddressObject(raw: unknown): AddressObject | null {
    const record = asRecord(raw);
    if (!record) return null;

    const address: AddressObject = {
        street: pickString(record.streetAddress, record.street, record.addressLine1),
        city: pickString(record.city, record.addressLocality),
        state: pickString(record.state, record.addressRegion),
        zip: pickString(record.zipCode, record.postalCode, record.zip),
        country: pickString(record.country, record.addressCountry),
        formatted: pickString(record.formattedAddress, record.formatted, record.name),
    };

    if (!address.formatted) {
        const parts = [address.street, address.city, address.state, address.zip, address.country].filter(Boolean);
        address.formatted = parts.length ? parts.join(', ') : null;
    }

    return Object.values(address).some(Boolean) ? address : null;
}

function parseCoordinates(raw: unknown): PartialBusinessProfile['coordinates'] {
    const record = asRecord(raw);
    if (!record) return null;

    const latitude = pickNumber(record.latitude, record.lat);
    const longitude = pickNumber(record.longitude, record.lng, record.lon);
    if (latitude == null || longitude == null) return null;
    return { latitude, longitude };
}

function parseGeoFromJsonLd(geo: unknown): PartialBusinessProfile['coordinates'] {
    const record = asRecord(geo);
    if (!record) return null;
    return parseCoordinates(record);
}

function parseCategories(raw: unknown): string[] {
    const categories: string[] = [];

    for (const item of asArray(raw)) {
        if (typeof item === 'string' && item.trim()) {
            categories.push(item.trim());
            continue;
        }
        const record = asRecord(item);
        if (!record) continue;
        const title = pickString(record.title, record.name, record.alias);
        if (title) categories.push(title);
    }

    return [...new Set(categories)];
}

function parsePriceRange(raw: unknown): string | null {
    const text = pickString(raw);
    if (!text) return null;
    const dollarMatch = text.match(/\$+/);
    if (dollarMatch) return dollarMatch[0];
    return text.length <= 4 ? text : null;
}

function parseYearEstablished(value: unknown): number | null {
    const text = pickString(value);
    if (!text) return null;
    const match = text.match(/\b(19|20)\d{2}\b/);
    if (!match) return null;
    const year = parseInt(match[0], 10);
    return Number.isFinite(year) ? year : null;
}

function computeYearsInBusiness(yearEstablished: number | null): number | null {
    if (!yearEstablished) return null;
    const years = new Date().getFullYear() - yearEstablished;
    return years >= 0 ? years : null;
}

function parseRatingDistribution(raw: unknown): RatingDistribution | null {
    const record = asRecord(raw);
    if (!record) return null;

    const dist: RatingDistribution = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
    let found = false;

    for (const star of ['1', '2', '3', '4', '5'] as const) {
        const count = pickNumber(record[star], record[`rating${star}`], record[`count${star}`]);
        if (count != null) {
            dist[star] = count;
            found = true;
        }
    }

    for (const item of asArray(record.ratingCounts ?? record.counts)) {
        const node = asRecord(item);
        if (!node) continue;
        const rating = pickNumber(node.rating, node.star, node.stars);
        const count = pickNumber(node.count, node.reviewCount, node.total);
        if (rating != null && count != null && rating >= 1 && rating <= 5) {
            dist[String(rating) as keyof RatingDistribution] = count;
            found = true;
        }
    }

    return found ? dist : null;
}

function parseHourEntriesFromGraphQL(business: Record<string, unknown>): HourEntry[] {
    const hoursRoot = asRecord(business.operationHours) ?? asRecord(business.hours);
    const weekly =
        asArray(hoursRoot?.regularHoursMergedWithSpecialHoursForCurrentWeek) ||
        asArray(hoursRoot?.regularHours) ||
        asArray(hoursRoot?.hours);

    const entries: HourEntry[] = [];

    for (const item of weekly) {
        const node = asRecord(item);
        if (!node) continue;

        const day =
            pickString(node.dayOfWeekShort, node.dayOfWeek, node.day, node.weekday) ??
            (typeof node.dayIndex === 'number' && node.dayIndex >= 0 && node.dayIndex < 7
                ? DAY_NAMES[node.dayIndex]
                : null);

        const times = asArray<string>(node.regularHours ?? node.hours ?? node.intervals);
        if (day && times.length) {
            for (const slot of times) {
                const text = pickString(slot);
                if (!text) continue;
                const [opens, closes] = text.split(/\s*[–-]\s*/);
                entries.push({
                    day,
                    opens: opens?.trim() || null,
                    closes: closes?.trim() || null,
                    isOvernight: /overnight|next day/i.test(text),
                });
            }
            continue;
        }

        const opens = pickString(node.start, node.opens, node.open);
        const closes = pickString(node.end, node.closes, node.close);
        if (day && (opens || closes)) {
            entries.push({
                day,
                opens,
                closes,
                isOvernight: Boolean(node.isOvernight),
            });
        }
    }

    return entries;
}

function parseHourEntriesFromJsonLd(raw: unknown): HourEntry[] {
    const entries: HourEntry[] = [];
    for (const spec of asArray(raw)) {
        if (typeof spec !== 'string') continue;
        const match = spec.match(/^([A-Za-z]+)\s+(.+)$/);
        if (!match) continue;
        const day = match[1];
        const times = match[2].split(',').map((t) => t.trim()).filter(Boolean);
        for (const slot of times) {
            const [opens, closes] = slot.split(/\s*[–-]\s*/);
            entries.push({
                day,
                opens: opens?.trim() || null,
                closes: closes?.trim() || null,
                isOvernight: /overnight|next day/i.test(slot),
            });
        }
    }
    return entries;
}

function parseSocialLinks(raw: unknown): SocialLink[] {
    const links: SocialLink[] = [];

    for (const item of asArray(raw)) {
        const record = asRecord(item);
        if (!record) continue;
        const url = pickString(record.url, record.link, record.href);
        if (!url || !url.startsWith('http')) continue;
        const platform =
            pickString(record.platform, record.name, record.type) ?? inferSocialPlatform(url);
        links.push({ platform: platform ?? 'unknown', url });
    }

    return links;
}

function inferSocialPlatform(url: string): string | null {
    const lower = url.toLowerCase();
    if (lower.includes('facebook.com')) return 'facebook';
    if (lower.includes('instagram.com')) return 'instagram';
    if (lower.includes('twitter.com') || lower.includes('x.com')) return 'twitter';
    if (lower.includes('linkedin.com')) return 'linkedin';
    if (lower.includes('tiktok.com')) return 'tiktok';
    if (lower.includes('youtube.com')) return 'youtube';
    return null;
}

function parseAmenities(business: Record<string, unknown>): string[] {
    const amenities = new Set<string>();

    for (const group of asArray(business.amenityGroups ?? business.amenities ?? business.highlights)) {
        const record = asRecord(group);
        if (!record) {
            const text = pickString(group);
            if (text) amenities.add(text);
            continue;
        }

        for (const item of asArray(record.amenities ?? record.items ?? record.values)) {
            const node = asRecord(item);
            const title = pickString(node?.title, node?.name, node?.displayText, item);
            if (title) amenities.add(title);
        }
    }

    for (const attr of asArray(business.attributes ?? business.platformAttributes)) {
        const record = asRecord(attr);
        const title = pickString(record?.displayText, record?.name, record?.value, attr);
        if (title) amenities.add(title);
    }

    return [...amenities];
}

function parsePhotoUrls(business: Record<string, unknown>): string[] {
    const urls = new Set<string>();

    const mediaEdges = asArray(
        asRecord(asRecord(business.media)?.orderedMediaItems)?.edges ??
            asRecord(business.photoCarousel)?.photos,
    );

    for (const edge of mediaEdges) {
        const node = asRecord(asRecord(edge)?.node ?? edge);
        if (!node) continue;
        const direct = pickString(node.photoUrl, node.url, node.src);
        if (direct) urls.add(direct);
        const encid = pickString(node.encid, node.encId);
        if (encid) urls.add(`https://s3-media0.fl.yelpcdn.com/bphoto/${encid}/l.jpg`);
    }

    const primary = pickString(business.photoUrl, business.imageUrl, business.primaryPhotoUrl);
    if (primary) urls.add(primary);

    return [...urls].slice(0, 50);
}

function parseMenuFromBusiness(business: Record<string, unknown>): {
    menuUrl: string | null;
    menuItems: ParsedBusinessDetails['menuItems'];
} {
    const menuUrl = pickString(
        asRecord(business.menu)?.url,
        business.menuUrl,
        business.externalMenuUrl,
    );

    const items: NonNullable<ParsedBusinessDetails['menuItems']> = [];
    for (const raw of asArray(asRecord(business.menu)?.items ?? business.menuItems)) {
        const record = asRecord(raw);
        if (!record) continue;
        const name = pickString(record.name, record.title);
        if (!name) continue;
        items.push({
            name,
            price: pickString(record.price, record.displayPrice),
            description: pickString(record.description, record.details),
        });
    }

    return { menuUrl, menuItems: items.length ? items : null };
}

function parsePlatformAttributes(business: Record<string, unknown>): Record<string, unknown> {
    const attrs: Record<string, unknown> = {};

    for (const item of asArray(business.attributes ?? business.platformAttributes)) {
        const record = asRecord(item);
        if (!record) continue;
        const key = pickString(record.name, record.alias, record.id);
        if (key) attrs[key] = record.value ?? record.displayText ?? true;
    }

    for (const [key, value] of Object.entries(business)) {
        if (key.startsWith('is') && typeof value === 'boolean') {
            attrs[key] = value;
        }
    }

    return attrs;
}

function deepFindContactFields(payload: unknown): { phone: string | null; website: string | null } {
    let phone: string | null = null;
    let website: string | null = null;

    const walk = (node: unknown): void => {
        if (!node || (phone && website)) return;
        if (Array.isArray(node)) {
            for (const item of node) walk(item);
            return;
        }
        if (typeof node !== 'object') return;

        const record = node as Record<string, unknown>;
        if (!phone) {
            phone = parsePhone(
                pickString(
                    record.telephone,
                    record.phoneNumber,
                    record.displayPhone,
                    record.phone,
                    asRecord(record.contactPoint)?.telephone,
                ),
            );
        }
        if (!website) {
            const candidate = pickString(
                record.websiteUrl,
                record.externalUrl,
                asRecord(record.website)?.url,
            );
            if (
                candidate &&
                isExternalWebsiteUrl(candidate)
            ) {
                website = candidate;
            }
            if (!website && typeof record.url === 'string' && record.url.includes('biz_redir')) {
                website = record.url;
            }
        }

        for (const value of Object.values(record)) {
            if (!phone || !website) walk(value);
        }
    };

    walk(payload);
    return { phone, website };
}

function mergeDetails(
    base: PartialBusinessProfile,
    extras: BusinessDetailsExtras,
): ParsedBusinessDetails {
    return { ...base, ...extras };
}

function parseGraphQLBusiness(business: Record<string, unknown>, url?: string): ParsedBusinessDetails | null {
    const extras = emptyExtras();
    const alias = pickString(business.alias);
    const encBizId = pickString(business.encid, business.encBizId, business.encId);
    const profileUrl =
        pickString(business.url, business.shareUrl) ??
        (alias ? `https://www.yelp.com/biz/${alias}` : url ?? '');

    const location = asRecord(business.location);
    const address = parseAddressObject(location?.address ?? business.address);
    const coordinates =
        parseCoordinates(location?.geo ?? location?.coordinates ?? business.geo) ??
        parseCoordinates(business);

    const jsonLdRating = asRecord(business.aggregateRating);
    const phone = parsePhone(
        pickString(
            business.phoneNumber,
            business.displayPhone,
            business.phone,
            business.telephone,
            asRecord(business.contactPoint)?.telephone,
        ),
    );
    const websiteRaw = pickString(
        business.websiteUrl,
        business.externalUrl,
        asRecord(business.website)?.url,
        business.website,
        ...asArray<string>(business.sameAs).filter(
            (u) => typeof u === 'string' && isExternalWebsiteUrl(u),
        ),
    );
    const website = isExternalWebsiteUrl(websiteRaw) ? websiteRaw : null;

    const categories = parseCategories(business.categories);
    const yearEstablished =
        parseYearEstablished(business.yearEstablished) ??
        parseYearEstablished(business.foundingDate) ??
        parseYearEstablished(business.dateEstablished);

    extras.hours = parseHourEntriesFromGraphQL(business);
    extras.amenities = parseAmenities(business);
    extras.socialLinks = parseSocialLinks(business.socialMediaLinks ?? business.socialLinks);
    extras.ratingDistribution = parseRatingDistribution(
        business.reviewCountsByRating ?? business.ratingCounts ?? business.reviewRatingCounts,
    );
    extras.photoUrls = parsePhotoUrls(business);
    extras.logoUrl = pickString(business.logoUrl, business.logo);
    extras.serviceArea = (() => {
        const areas = asArray(business.serviceArea ?? business.serviceAreas)
            .map((a) => pickString(asRecord(a)?.name, asRecord(a)?.title, a))
            .filter(Boolean) as string[];
        return areas.length ? areas : null;
    })();
    extras.paymentMethods = (() => {
        const methods = asArray(business.paymentMethods ?? business.acceptedPaymentMethods)
            .map((m) => pickString(asRecord(m)?.displayText, asRecord(m)?.name, m))
            .filter(Boolean) as string[];
        return methods.length ? methods : null;
    })();
    extras.yearEstablished = yearEstablished;
    extras.yearsInBusiness = computeYearsInBusiness(yearEstablished);
    extras.isOpenNow =
        typeof business.isOpenNow === 'boolean'
            ? business.isOpenNow
            : typeof business.openNow === 'boolean'
              ? business.openNow
              : null;
    extras.ownerName = pickString(
        asRecord(business.ownerOrManager)?.name,
        asRecord(business.businessOwner)?.name,
        business.ownerName,
    );
    extras.bookingUrl = pickString(
        asRecord(business.reservationProvider)?.url,
        asRecord(business.reservationInfo)?.url,
        business.bookingUrl,
    );
    extras.platformAttributes = parsePlatformAttributes(business);

    const menu = parseMenuFromBusiness(business);
    extras.menuUrl = menu.menuUrl;
    extras.menuItems = menu.menuItems;

    const neighborhoods = asArray(location?.neighborhoods);
    const firstNeighborhood = asRecord(neighborhoods[0]);

    const profile: PartialBusinessProfile = {
        name: pickString(business.name) ?? undefined,
        bizId: alias,
        encBizId,
        url: profileUrl,
        yelpProfileUrl: profileUrl,
        phone,
        phoneE164: normalizePhoneE164(phone),
        website,
        rating: pickNumber(business.rating, jsonLdRating?.ratingValue) ??
            parseRating(pickString(business.rating, jsonLdRating?.ratingValue)),
        reviewCount:
            pickNumber(business.reviewCount, jsonLdRating?.reviewCount) ??
            parseReviewCount(pickString(business.reviewCount, jsonLdRating?.reviewCount)),
        priceRange: parsePriceRange(business.priceRange),
        categories,
        primaryCategory: categories[0] ?? null,
        description: truncateText(
            pickString(business.description, business.history, business.specialties),
            2000,
        ),
        address,
        neighborhood: pickString(firstNeighborhood?.name, location?.neighborhood),
        city: address?.city ?? pickString(location?.city),
        state: address?.state ?? pickString(location?.state),
        zip: address?.zip ?? pickString(location?.zipCode),
        country: address?.country ?? pickString(location?.country),
        coordinates,
        isClaimed: typeof business.isClaimed === 'boolean' ? business.isClaimed : null,
        isClosed: typeof business.isClosed === 'boolean' ? business.isClosed : null,
        imageUrl: extras.photoUrls[0] ?? pickString(business.primaryPhotoUrl, business.photoUrl),
    };

    if (!profile.name && !profile.encBizId && !profile.phone) return null;
    return mergeDetails(profile, extras);
}

/** Parse GetLocalBusinessJsonLinkedData GraphQL batch item. */
export function parseBusinessDetailsGraphQL(payload: unknown, url?: string): ParsedBusinessDetails | null {
    const items = Array.isArray(payload) ? payload : [payload];
    for (const item of items) {
        const record = asRecord(item);
        const data = asRecord(record?.data);
        const business =
            asRecord(data?.business) ??
            asRecord(data?.localBusiness) ??
            parseJsonLinkedDataRecord(data?.localBusinessJsonLinkedData) ??
            parseJsonLinkedDataRecord(data?.jsonLinkedData);
        if (business) {
            const parsed = parseGraphQLBusiness(business as Record<string, unknown>, url);
            if (parsed) {
                if (!parsed.phone || !parsed.website) {
                    const deep = deepFindContactFields(item);
                    if (!parsed.phone && deep.phone) {
                        parsed.phone = deep.phone;
                        parsed.phoneE164 = normalizePhoneE164(deep.phone);
                    }
                    if (!parsed.website && deep.website) parsed.website = deep.website;
                }
                return parsed;
            }
        }
    }

    const root = asRecord(payload);
    const business =
        asRecord(root?.business) ??
        asRecord(asRecord(root?.data)?.business) ??
        parseJsonLinkedDataRecord(asRecord(root?.data)?.localBusinessJsonLinkedData);
    if (business) {
        const parsed = parseGraphQLBusiness(business, url);
        if (parsed) {
            if (!parsed.phone || !parsed.website) {
                const deep = deepFindContactFields(payload);
                if (!parsed.phone && deep.phone) {
                    parsed.phone = deep.phone;
                    parsed.phoneE164 = normalizePhoneE164(deep.phone);
                }
                if (!parsed.website && deep.website) parsed.website = deep.website;
            }
            return parsed;
        }
    }

    const deepOnly = deepFindContactFields(payload);
    if (deepOnly.phone || deepOnly.website) {
        const profile: PartialBusinessProfile = {
            phone: deepOnly.phone,
            phoneE164: normalizePhoneE164(deepOnly.phone),
            website: deepOnly.website,
            url: url ?? '',
        };
        return mergeDetails(profile, emptyExtras());
    }

    return null;
}

function parseJsonLinkedDataRecord(value: unknown): Record<string, unknown> | null {
    if (typeof value === 'string') {
        try {
            return asRecord(JSON.parse(value));
        } catch {
            return null;
        }
    }
    const record = asRecord(value);
    if (!record) return null;

    // GraphQL may nest JSON-LD under localBusinessJsonLinkedData.jsonLinkedData
    const nested = asRecord(record.jsonLinkedData) ?? asRecord(record.localBusinessJsonLinkedData);
    if (nested && (nested['@type'] || nested.telephone || nested.name)) {
        return nested;
    }

    return record;
}

function findBusinessJsonLd(blocks: unknown[]): Record<string, unknown> | null {
    for (const block of blocks) {
        if (Array.isArray(block)) {
            const nested = findBusinessJsonLd(block);
            if (nested) return nested;
            continue;
        }
        const record = asRecord(block);
        if (!record) continue;

        const type = record['@type'];
        const types = Array.isArray(type) ? type : [type];
        if (types.some((t) => typeof t === 'string' && BUSINESS_JSONLD_TYPES.has(t))) {
            return record;
        }

        if (record['@graph']) {
            const nested = findBusinessJsonLd(asArray(record['@graph']));
            if (nested) return nested;
        }
    }
    return null;
}

function parseJsonLdBlocks(html: string): ParsedBusinessDetails | null {
    const scripts = html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
    const blocks: unknown[] = [];

    for (const match of scripts) {
        try {
            blocks.push(JSON.parse(match[1].trim()));
        } catch {
            // skip invalid JSON-LD
        }
    }

    const business = findBusinessJsonLd(blocks);
    if (!business) return null;

    const extras = emptyExtras();
    const address = parseAddressObject(business.address);
    const phone = parsePhone(pickString(business.telephone));
    const websiteRaw = pickString(business.url, business.sameAs);
    const website = isExternalWebsiteUrl(websiteRaw) ? websiteRaw : null;
    const ratingValue = pickNumber(asRecord(business.aggregateRating)?.ratingValue);
    const reviewCount = pickNumber(asRecord(business.aggregateRating)?.reviewCount);
    const categories = parseCategories(
        business.category ?? business.servesCuisine ?? business.additionalType,
    );
    const yearEstablished = parseYearEstablished(business.foundingDate ?? business.dateCreated);
    extras.hours = parseHourEntriesFromJsonLd(business.openingHours ?? business.openingHoursSpecification);
    extras.yearEstablished = yearEstablished;
    extras.yearsInBusiness = computeYearsInBusiness(yearEstablished);

    const profile: PartialBusinessProfile = {
        name: pickString(business.name) ?? undefined,
        url: pickString(business.url) ?? '',
        yelpProfileUrl: pickString(business.url),
        phone,
        phoneE164: normalizePhoneE164(phone),
        website,
        rating: ratingValue,
        reviewCount: reviewCount ?? null,
        categories,
        primaryCategory: categories[0] ?? pickString(business.category),
        description: truncateText(pickString(business.description), 2000),
        address,
        city: address?.city ?? null,
        state: address?.state ?? null,
        zip: address?.zip ?? null,
        country: address?.country ?? null,
        coordinates: parseGeoFromJsonLd(business.geo),
        imageUrl: pickString(business.image, business.logo),
    };

    return mergeDetails(profile, extras);
}

function parseApolloBusinessNodes(html: string, url?: string): ParsedBusinessDetails | null {
    const scripts = html.matchAll(/<script[^>]+type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi);

    for (const match of scripts) {
        const cleaned = decodeHtmlEntities(match[1].replace(/<!--|-->/g, '').trim());
        if (!cleaned.includes('__typename') && !cleaned.includes('Business')) continue;

        try {
            const payload = JSON.parse(cleaned) as Record<string, unknown>;
            for (const value of Object.values(payload)) {
                const record = asRecord(value);
                if (record?.__typename === 'Business') {
                    const parsed = parseGraphQLBusiness(record, url);
                    if (parsed) return parsed;
                }
            }
        } catch {
            // continue
        }
    }

    return null;
}

function parseHypernovaPayload(html: string, url?: string): ParsedBusinessDetails | null {
    const match = html.match(/data-hypernova-key="[^"]+"[^>]*><!--([\s\S]*?)-->/i);
    if (!match?.[1]) return null;

    try {
        const payload = JSON.parse(match[1]) as Record<string, unknown>;
        for (const value of Object.values(payload)) {
            const record = asRecord(value);
            if (record?.__typename === 'Business') {
                const parsed = parseGraphQLBusiness(record, url);
                if (parsed) return parsed;
            }
        }
    } catch {
        return null;
    }

    return null;
}

function parseCheerioFallback($: CheerioAPI, html: string, url: string): ParsedBusinessDetails | null {
    const extras = emptyExtras();

    const name =
        $('h1').first().text().trim() ||
        $('meta[property="og:title"]').attr('content')?.trim() ||
        $('[data-testid="biz-name"]').first().text().trim() ||
        undefined;

    const phone =
        parsePhone($('p:contains("Phone")').next().text()) ??
        parsePhone($('[href^="tel:"]').first().attr('href')?.replace(/^tel:/i, '')) ??
        parsePhone($('[data-testid="phone-link"]').first().attr('href')?.replace(/^tel:/i, '')) ??
        parsePhone(html.match(/"phoneNumber"\s*:\s*"([^"]+)"/i)?.[1]) ??
        parsePhone(html.match(/"telephone"\s*:\s*"([^"]+)"/i)?.[1]);

    const website =
        (() => {
            let found: string | null = null;
            $('a[href]').each((_, el) => {
                if (found) return;
                const href = $(el).attr('href');
                const text = $(el).text().trim().toLowerCase();
                if (
                    href &&
                    !href.startsWith('mailto:') &&
                    !href.startsWith('tel:') &&
                    (href.includes('biz_redir') || text === 'website' || text === 'official website')
                ) {
                    found = href;
                }
            });
            return found;
        })() ??
        html.match(/"websiteUrl"\s*:\s*"([^"]+)"/i)?.[1] ??
        null;

    const ratingText =
        $('[aria-label*="star rating"]').first().attr('aria-label') ??
        $('[class*="star"]').first().attr('aria-label') ??
        $('.review-count').prev().text();

    const reviewText =
        $('a[href*="#reviews"]').first().text() ||
        $('[class*="review-count"]').first().text() ||
        html.match(/"reviewCount"\s*:\s*(\d+)/i)?.[1];

    const encBizId = parseEncBizId(html);
    const alias = url.match(/\/biz\/([^/?#]+)/i)?.[1] ?? null;

    const categories: string[] = [];
    $('span[class*="category"]').each((_, el) => {
        const text = $(el).text().trim();
        if (text) categories.push(text);
    });

    const profile: PartialBusinessProfile = {
        name,
        bizId: alias ? decodeURIComponent(alias) : null,
        encBizId,
        url,
        yelpProfileUrl: url,
        phone,
        phoneE164: normalizePhoneE164(phone),
        website,
        rating: parseRating(ratingText ?? undefined),
        reviewCount: parseReviewCount(reviewText ?? undefined),
        categories: [...new Set(categories)],
        primaryCategory: categories[0] ?? null,
        imageUrl: $('meta[property="og:image"]').attr('content')?.trim() ?? null,
    };

    const ratingDistMatch = html.match(/"reviewCountsByRating"\s*:\s*(\{[^}]+\})/i);
    if (ratingDistMatch) {
        try {
            extras.ratingDistribution = parseRatingDistribution(JSON.parse(ratingDistMatch[1]));
        } catch {
            extras.ratingDistribution = null;
        }
    }

    if (!name && !encBizId && !phone) return null;
    return mergeDetails(profile, extras);
}

/**
 * Supplemental field extraction from the biz page's embedded Apollo JSON.
 * Current Yelp markup keeps phone/rating/reviewCount out of JSON-LD; they live
 * in the embedded GraphQL cache as `phoneNumber.formatted`, `"rating":x`, `"reviewCount":n`.
 */
function extractEmbeddedBizFields(rawHtml: string): {
    phone: string | null;
    rating: number | null;
    reviewCount: number | null;
    website: string | null;
} {
    // Embedded state is sometimes HTML-entity-encoded (&quot;) — decode a working copy.
    const html = rawHtml.includes('&quot;') ? rawHtml.replace(/&quot;/g, '"').replace(/&amp;/g, '&') : rawHtml;

    const phoneMatch =
        html.match(/"phoneNumber"\s*:\s*\{[^}]*?"formatted"\s*:\s*"([^"]+)"/) ??
        html.match(/"formattedPhoneNumber"\s*:\s*"([+\d()\-.\s]{7,})"/);
    const phone = parsePhone(phoneMatch?.[1]);

    // Business aggregate rating: plain, flattened (`"rating":[idx,4.5]`), or JSON-LD.
    const ratingMatch =
        html.match(/"rating"\s*:\s*([\d.]+)\s*,\s*"yelpGuaranteed"/) ??
        html.match(/"rating"\s*:\s*\[\s*\d+\s*,\s*([\d.]+)\s*\]/) ??
        html.match(/"aggregateRating"\s*:\s*\{[^}]*?"ratingValue"\s*:\s*"?([\d.]+)"?/);
    const rating = ratingMatch ? Number.parseFloat(ratingMatch[1]) : null;

    // reviewCount: pick the largest occurrence (business total, not per-review).
    let reviewCount: number | null = null;
    for (const m of html.matchAll(/"reviewCount"\s*:\s*(\d+)/g)) {
        const n = Number.parseInt(m[1], 10);
        if (Number.isFinite(n) && (reviewCount === null || n > reviewCount)) reviewCount = n;
    }

    // Prefer the real external website over menu/order redirects. Yelp wraps the
    // destination in a biz_redir link tagged with `website_link_type=website`.
    let website: string | null = null;
    const websiteRedir = html.match(/biz_redir[^"]*?url=([^&"]+)[^"]*?website_link_type=website/);
    if (websiteRedir?.[1]) {
        try {
            website = decodeURIComponent(websiteRedir[1]);
        } catch {
            website = websiteRedir[1];
        }
    }
    if (!website) {
        const websiteMatch = html.match(/"website"\s*:\s*\{[^}]*?"href"\s*:\s*"([^"]+)"/);
        website = websiteMatch?.[1] ?? null;
    }

    return { phone, rating, reviewCount, website };
}

/** Parse business detail HTML (JSON-LD, Apollo cache, Hypernova, cheerio). */
export function parseBusinessDetailsHtml(html: string, url: string): ParsedBusinessDetails | null {
    const parsed =
        parseJsonLdBlocks(html) ??
        parseApolloBusinessNodes(html, url) ??
        parseHypernovaPayload(html, url) ??
        parseCheerioFallback(load(html), html, url);

    if (!parsed) return null;

    // Fill business fields that current markup keeps only in embedded JSON.
    const embedded = extractEmbeddedBizFields(html);
    if (!parsed.phone && embedded.phone) {
        parsed.phone = embedded.phone;
        parsed.phoneE164 = normalizePhoneE164(embedded.phone);
    }
    if ((parsed.rating == null || parsed.rating === 0) && embedded.rating != null) {
        parsed.rating = embedded.rating;
    }
    if ((parsed.reviewCount == null || parsed.reviewCount < (embedded.reviewCount ?? 0)) && embedded.reviewCount != null) {
        parsed.reviewCount = embedded.reviewCount;
    }
    // Override when the existing website is a Yelp redirect/menu link and we found
    // a real external website in the embedded biz_redir data.
    const existingIsRedirect = !parsed.website || /biz_redir|link_type=menu|\/menu\b/i.test(parsed.website);
    if (embedded.website && isExternalWebsiteUrl(embedded.website) && (existingIsRedirect || !parsed.website)) {
        parsed.website = embedded.website;
    }

    return parsed;
}

export interface BusinessDetailsParseOptions {
    includeHours?: boolean;
    includeAmenities?: boolean;
    includePhotos?: boolean;
    includeMenu?: boolean;
    includeRatingDistribution?: boolean;
    includeSocialLinks?: boolean;
    includeServiceArea?: boolean;
    includePaymentMethods?: boolean;
}

/** Apply include toggles to parsed details. */
export function applyBusinessDetailsToggles(
    details: ParsedBusinessDetails,
    options: BusinessDetailsParseOptions,
): ParsedBusinessDetails {
    const result = { ...details };

    if (options.includeHours === false) {
        result.hours = [];
        result.isOpenNow = null;
    }
    if (options.includeAmenities === false) result.amenities = [];
    if (options.includePhotos === false) {
        result.photoUrls = [];
        result.logoUrl = null;
    }
    if (options.includeMenu === false) {
        result.menuUrl = null;
        result.menuItems = null;
    }
    if (options.includeRatingDistribution === false) result.ratingDistribution = null;
    if (options.includeSocialLinks === false) result.socialLinks = [];
    if (options.includeServiceArea === false) result.serviceArea = null;
    if (options.includePaymentMethods === false) result.paymentMethods = null;

    return result;
}

/** Parse GraphQL response or HTML into a full business details profile. */
export function parseBusinessDetails(
    payload: unknown,
    options: BusinessDetailsParseOptions & { url?: string; html?: string } = {},
): ParsedBusinessDetails | null {
    const { url, html, ...toggles } = options;

    let parsed: ParsedBusinessDetails | null = null;

    if (payload && typeof payload === 'object') {
        parsed = parseBusinessDetailsGraphQL(payload, url);
    }

    if (!parsed && html && url) {
        parsed = parseBusinessDetailsHtml(html, url);
    }

    if (!parsed) return null;
    return applyBusinessDetailsToggles(parsed, toggles);
}
