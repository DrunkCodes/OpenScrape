/**
 * Extraction layer — ported from the proven Houzz collection module.
 *
 * Everything here turns a retrieved listing or professional record into the
 * actor's own output shape. Field names match the proven implementation so the
 * dataset stays stable, and every value is coerced into the declared type
 * (nothing from an upstream shape is ever passed through verbatim).
 */

import type {
    AddressRecord,
    LicenseInfo,
    ProfessionalFeatureType,
    ProfessionalRecord,
    ReviewRecord,
    ReviewSnippet,
    SocialLinks,
} from '../types.js';

// ── Coercion helpers ─────────────────────────────────────────────────────────

function str(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const text = String(value).trim();
    return text ? text : null;
}

function num(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function bool(value: unknown): boolean | null {
    return typeof value === 'boolean' ? value : null;
}

function strArr(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.map((item) => str(item)).filter((item): item is string => item !== null);
}

function asRec(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

function asArr(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

// ── Social + contact helpers ─────────────────────────────────────────────────

const SOCIAL_DOMAINS: Record<string, string[]> = {
    facebook: ['facebook.com', 'fb.com'],
    instagram: ['instagram.com'],
    twitter: ['twitter.com', 'x.com'],
    linkedin: ['linkedin.com'],
    youtube: ['youtube.com', 'youtu.be'],
    pinterest: ['pinterest.com', 'pinterest.co.uk', 'pinterest.ca', 'pinterest.com.au'],
    tiktok: ['tiktok.com'],
};

const SOCIAL_HOSTS = [
    'houzz.com',
    'facebook.com',
    'fb.com',
    'instagram.com',
    'twitter.com',
    'x.com',
    'linkedin.com',
    'youtube.com',
    'youtu.be',
    'pinterest.com',
    'pinterest.co.uk',
    'pinterest.ca',
    'pinterest.com.au',
    'tiktok.com',
];

/**
 * Exact host or true subdomain match. Substring matching is not safe here:
 * "buildwithustx.com" ends with the letters of "x.com" without being X.
 */
function hostMatches(hostname: string, domain: string): boolean {
    return hostname === domain || hostname.endsWith(`.${domain}`);
}

/** Map a list of URLs onto the known social platforms (first match wins). */
export function extractSocialsFromUrls(urls: readonly string[]): SocialLinks | null {
    const socials: SocialLinks = {};
    for (const candidate of urls) {
        const value = str(candidate);
        if (!value) continue;
        let hostname: string;
        try {
            hostname = new URL(value.startsWith('http') ? value : `https://${value}`).hostname.toLowerCase();
        } catch {
            continue;
        }
        for (const [platform, domains] of Object.entries(SOCIAL_DOMAINS)) {
            const key = platform as keyof SocialLinks;
            if (!socials[key] && domains.some((domain) => hostMatches(hostname, domain))) {
                socials[key] = value;
            }
        }
    }
    return Object.keys(socials).length > 0 ? socials : null;
}

/** First non-social link in a list of declared profile URLs. */
export function extractWebsiteFromSameAs(sameAs: unknown): string | null {
    for (const candidate of asArr(sameAs)) {
        const value = str(candidate);
        if (!value) continue;
        const lower = value.toLowerCase();
        const hostname = safeHostname(lower);
        if (!hostname || !SOCIAL_HOSTS.some((domain) => hostMatches(hostname, domain))) return value;
    }
    return null;
}

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
function safeHostname(value: string): string | null {
    try {
        return new URL(value.startsWith('http') ? value : `https://${value}`).hostname.toLowerCase();
    } catch {
        return null;
    }
}

/** Placeholder, parking and infrastructure addresses — never a real lead. */
const JUNK_EMAIL_PARTS = [
    'example',
    'schema.org',
    'w3.org',
    'xmlns',
    'sentry',
    'wixpress',
    'godaddy',
    'squarespace',
    'shopify.com',
    'cloudflare',
    'domain.com',
    'yourdomain',
    'email.com',
    'companyname.com',
    'filler@',
    'test@',
    'name@',
    '.jpg',
    '.jpeg',
    '.png',
    '.gif',
    '.svg',
    '.css',
    '.js',
    '.webp',
    '.avif',
];

/** Turn HTML entities back into characters so obfuscated addresses match. */
function decodeEntities(html: string): string {
    return html
        .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
        .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(Number.parseInt(code, 16)))
        .replace(/&commat;/g, '@')
        .replace(/&period;/g, '.')
        .replace(/&amp;/g, '&');
}

function isUsableEmail(email: string): boolean {
    const lower = email.toLowerCase();
    if (lower.length > 120) return false;
    if (JUNK_EMAIL_PARTS.some((part) => lower.includes(part))) return false;
    const [, domain] = lower.split('@');
    if (!domain || !domain.includes('.')) return false;
    if (/\.(png|jpe?g|gif|svg|css|js|webp|avif|woff2?)$/.test(domain)) return false;
    return true;
}

/** Public contact addresses listed on a page. */
export function extractEmails(html: string): string[] {
    const found = new Set<string>();
    if (!html) return [];

    for (const match of html.matchAll(/mailto:([^"'?\s>]+)/gi)) {
        const email = str(match[1])?.toLowerCase();
        if (email && isUsableEmail(email)) found.add(email);
    }

    const noScripts = decodeEntities(
        html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' '),
    );

    for (const match of noScripts.match(EMAIL_PATTERN) ?? []) {
        const email = match.toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }

    return [...found];
}

/** Social links declared as raw URLs inside a record's own fields. */
export function extractProfileUrlAndId(candidate: unknown): { profileUrl: string | null; proId: string | null } {
    const value = str(candidate);
    if (!value) return { profileUrl: null, proId: null };
    const idMatch = value.match(/pf~(\d+)/);
    return { profileUrl: value, proId: idMatch ? idMatch[1] : null };
}

// ── Record factories ─────────────────────────────────────────────────────────

export function emptyProfessionalRecord(featureType: ProfessionalFeatureType): ProfessionalRecord {
    return {
        featureType,
        name: null,
        proId: null,
        profileUrl: null,
        category: null,
        contactName: null,
        phone: null,
        phones: [],
        website: null,
        email: null,
        emails: [],
        address: null,
        location: null,
        city: null,
        state: null,
        zipCode: null,
        country: null,
        latitude: null,
        longitude: null,
        rating: null,
        reviewCount: null,
        description: null,
        thumbnail: null,
        images: [],
        socials: null,
        linkedinUrl: null,
        facebookUrl: null,
        instagramUrl: null,
        twitterUrl: null,
        badges: [],
        standouts: [],
        merits: [],
        services: [],
        serviceAreas: [],
        licenseNumber: null,
        licenseInfo: null,
        verified: null,
        licenseVerified: null,
        costEstimate: null,
        awards: [],
        projectCount: null,
        status: null,
        mostRecentReview: null,
        featuredReview: null,
        leadDetailsComplete: null,
        searchQuery: null,
        searchLocation: null,
        searchTaskIndex: null,
        searchTaskLabel: null,
        position: null,
        scrapedAt: new Date().toISOString(),
    };
}

/** Flatten the address into the top-level location fields for table export. */
export function applyAddress(record: ProfessionalRecord, address: AddressRecord | null): void {
    record.address = address;
    record.city = address?.city ?? null;
    record.state = address?.state ?? null;
    record.zipCode = address?.zipCode ?? null;
    record.country = address?.country ?? null;

    const parts = [address?.street, address?.city, address?.state, address?.zipCode]
        .map((part) => str(part))
        .filter((part): part is string => part !== null);
    record.location = parts.length ? parts.join(', ') : null;
}

function applySocials(record: ProfessionalRecord, socials: SocialLinks | null): void {
    if (!socials) return;
    record.socials = { ...(record.socials ?? {}), ...socials };
    record.linkedinUrl = record.socials.linkedin ?? null;
    record.facebookUrl = record.socials.facebook ?? null;
    record.instagramUrl = record.socials.instagram ?? null;
    record.twitterUrl = record.socials.twitter ?? null;
}

const LINK_TYPE_WEBSITE = new Set(['LINK_TYPE_BLOG', 'LINK_TYPE_WEBSITE']);

/** Pull contact name, socials, website and badges out of a user record. */
function mergeUserRecord(record: ProfessionalRecord, user: Record<string, unknown>): void {
    const displayName = str(user.displayName);
    if (displayName && !record.name) record.name = displayName;

    const contactName = str(user.contactName);
    if (contactName) record.contactName = contactName;

    const socialLinks = asArr(user.socialLinks).map(asRec);
    if (socialLinks.length) {
        const urls = socialLinks.map((link) => str(link.url)).filter((url): url is string => url !== null);
        applySocials(record, extractSocialsFromUrls(urls));
        for (const link of socialLinks) {
            const type = str(link.type);
            const url = str(link.url);
            if (!record.website && url && type && LINK_TYPE_WEBSITE.has(type)) record.website = url;
        }
    }

    const badges = strArr(
        asArr(user.badges).flatMap((badge) => {
            const entry = asRec(badge);
            return asArr(entry.badgeInfos).map((info) => str(asRec(info).title));
        }),
    );
    if (badges.length) record.badges = badges;
}

/** Merge the professional record's own fields onto the output row. */
function mergeProfessionalRecord(record: ProfessionalRecord, pro: Record<string, unknown>): void {
    const category = str(pro.proTypeDisplayName);
    if (category) record.category = category;

    const phone = str(pro.formattedPhone);
    if (phone) record.phone = phone;

    const description = str(pro.aboutMe);
    if (description) record.description = description;

    const reviewCount = num(pro.numReviews);
    if (reviewCount !== null) record.reviewCount = reviewCount;

    // Source ratings are stored on a 0–50 scale; output is 0–5.
    const rating = num(pro.reviewRating);
    if (rating !== null) record.rating = Math.round((rating / 10) * 10) / 10;

    const licence = str(pro.licenseNumber);
    if (licence) record.licenseNumber = licence;

    const costEstimate = str(pro.costEstimate);
    if (costEstimate) record.costEstimate = costEstimate;

    record.awards = strArr(pro.awards).length ? strArr(pro.awards) : record.awards;

    const services = strArr(pro.servicesProvidedList);
    if (services.length) record.services = services;
    else {
        const csv = str(pro.servicesProvided);
        if (csv) record.services = csv.split(',').map((s) => s.trim()).filter(Boolean);
    }

    const areas = strArr(pro.areasServedList);
    if (areas.length) record.serviceAreas = areas;
    else {
        const csv = str(pro.areasServed);
        if (csv) record.serviceAreas = csv.split(',').map((s) => s.trim()).filter(Boolean);
    }

    const website = str(pro.rawDomain);
    if (website) record.website = website;

    const verified = bool(pro.isProVerified);
    if (verified !== null) record.verified = verified;

    const licenseVerified = bool(pro.hasVerifiedLicense);
    if (licenseVerified !== null) record.licenseVerified = licenseVerified;

    const inactive = bool(pro.isInactivePro);
    if (inactive !== null) record.status = inactive ? 'inactive' : 'active';

    record.mostRecentReview = reviewSnippetFrom(pro.mostRecentReview, 'body', 'user');
    record.featuredReview = reviewSnippetFrom(pro.featuredReview, 'text', 'rawReview');
}

function reviewSnippetFrom(value: unknown, textKey: string, authorContainerKey: string): ReviewSnippet | null {
    const source = asRec(value);
    if (!Object.keys(source).length) return null;

    const authorContainer = asRec(source[authorContainerKey]);
    const author = str(asRec(authorContainer.user).displayName) ?? str(authorContainer.displayName);

    return { text: str(source[textKey]), author };
}

// ── Store-based listing extraction ───────────────────────────────────────────

interface StoresShape {
    ProfessionalStore: Record<string, unknown>;
    UserStore: Record<string, unknown>;
    BrowseOrder: string[];
    ProProfileStore: Record<string, unknown>;
    ProjectStore: Record<string, unknown>;
}

function readStores(payload: unknown): StoresShape | null {
    const stores = asRec(asRec(asRec(asRec(payload).data).stores).data);
    if (!Object.keys(stores).length) return null;

    const professional = asRec(asRec(stores.ProfessionalStore).data);
    const users = asRec(asRec(stores.UserStore).data);
    const browse = asRec(asRec(stores.ViewProfessionalsStore).data);

    const order = asArr(browse.browseProResults)
        .map((entry) => str(asRec(entry).proUserId))
        .filter((id): id is string => id !== null);

    return {
        ProfessionalStore: professional,
        UserStore: users,
        BrowseOrder: order,
        ProProfileStore: asRec(asRec(stores.ProProfileStore).data),
        ProjectStore: asRec(asRec(stores.ProjectStore).data),
    };
}

/**
 * One output row per professional on a listing record set.
 * `startPosition` keeps the position numbering continuous across a task.
 */
export function buildRecordsFromStores(
    payload: unknown,
    searchQuery: string | null,
    searchLocation: string | null,
    searchTaskIndex: number | null,
    searchTaskLabel: string | null,
): ProfessionalRecord[] {
    const stores = readStores(payload);
    if (!stores) return [];

    const professionalIds = stores.BrowseOrder.length
        ? stores.BrowseOrder
        : Object.keys(stores.ProfessionalStore);

    const records: ProfessionalRecord[] = [];
    for (const userId of professionalIds) {
        const pro = asRec(stores.ProfessionalStore[userId]);
        if (!Object.keys(pro).length) continue;

        const user = asRec(stores.UserStore[userId]);
        const record = emptyProfessionalRecord('search');

        mergeProfessionalRecord(record, pro);
        mergeUserRecord(record, user);

        const proId = str(pro.professionalId) ?? str(user.professionalId);
        record.proId = proId;
        record.profileUrl = str(user.houzzLink);

        applyAddress(record, {
            street: str(pro.address),
            city: str(pro.city),
            state: str(pro.state),
            zipCode: str(pro.zip),
            country: str(pro.country),
        });

        record.latitude = num(pro.latitude);
        record.longitude = num(pro.longitude);

        const imageId = str(user.profileImageId);
        if (imageId) record.thumbnail = `https://st.hzcdn.com/simgs/${imageId}_0-7858/_.jpg`;

        record.searchQuery = searchQuery;
        record.searchLocation = searchLocation;
        record.searchTaskIndex = searchTaskIndex;
        record.searchTaskLabel = searchTaskLabel;

        records.push(record);
    }

    return records;
}

/** Total result count and whether more result sets remain for this task. */
export function extractResultSetInfo(payload: unknown): {
    totalResults: number;
    hasMore: boolean;
    nextStart: number | null;
} | null {
    const browse = asRec(asRec(asRec(asRec(asRec(asRec(payload).data).stores).data).ViewProfessionalsStore).data);
    if (!Object.keys(browse).length) return null;

    const pagination = asRec(browse.paginationResponse);
    const position = asRec(browse.paginationObject);

    return {
        totalResults: num(pagination.totalResults) ?? 0,
        hasMore: pagination.hasMoreResults === true,
        nextStart: num(position.nextPageStart),
    };
}

/** Professional profile identifiers present on a listing record set. */
export function extractProUserIds(payload: unknown): string[] {
    const stores = readStores(payload);
    return stores?.BrowseOrder ?? [];
}

// ── Professional record extraction ───────────────────────────────────────────

/** Full profile row from a professional page. */
export function parseProfessionalPage(html: string, profileUrl: string): ProfessionalRecord {
    const record = emptyProfessionalRecord('provider_details');
    record.profileUrl = profileUrl;
    record.proId = str(profileUrl.match(/pf~(\d+)/)?.[1]);

    for (const match of html.matchAll(
        /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
    )) {
        try {
            const parsed = asRec(JSON.parse(match[1]));
            if (parsed['@type'] !== 'LocalBusiness') continue;

            record.name = str(parsed.name) ?? record.name;
            record.phone = str(parsed.telephone) ?? record.phone;
            record.thumbnail = str(parsed.image) ?? record.thumbnail;
            if (Array.isArray(parsed.image)) record.images = strArr(parsed.image);
            record.description = str(parsed.description) ?? record.description;

            const address = asRec(parsed.address);
            if (Object.keys(address).length) {
                applyAddress(record, {
                    street: str(address.streetAddress),
                    city: str(address.addressLocality),
                    state: str(address.addressRegion),
                    zipCode: str(address.postalCode),
                    country: str(address.addressCountry),
                });
            }

            const geo = asRec(parsed.geo);
            record.latitude = num(geo.latitude) ?? record.latitude;
            record.longitude = num(geo.longitude) ?? record.longitude;

            const aggregate = asRec(parsed.aggregateRating);
            record.rating = num(aggregate.ratingValue) ?? record.rating;
            record.reviewCount = num(aggregate.reviewCount) ?? record.reviewCount;

            if (parsed.sameAs) {
                applySocials(record, extractSocialsFromUrls(strArr(parsed.sameAs)));
                record.website = extractWebsiteFromSameAs(parsed.sameAs) ?? record.website;
            }
        } catch {
            /* skip malformed block */
        }
    }

    const stores = readStores(readListingPayload(html));
    if (stores) {
        const professionalIds = Object.keys(stores.ProfessionalStore);
        const userId = professionalIds[0];
        if (userId) {
            mergeProfessionalRecord(record, asRec(stores.ProfessionalStore[userId]));
            mergeUserRecord(record, asRec(stores.UserStore[userId]));
            const name = str(asRec(stores.ProfessionalStore[userId]).displayName);
            if (name) record.name = name;
        }
        mergeProfileStore(record, stores.ProProfileStore);
        mergeProjects(record, stores.ProjectStore);
    }

    record.emails = extractEmails(html);
    if (!record.socials) applySocials(record, extractSocialsFromHtml(html));
    record.leadDetailsComplete = true;

    return record;
}

/** Structured payload embedded in a retrieved page, or null when absent. */
export function readListingPayload(html: string): unknown {
    const match = html.match(/id="hz-ctx"[^>]*>([\s\S]*?)<\/script>/);
    if (!match) return null;
    try {
        return JSON.parse(match[1]);
    } catch {
        return null;
    }
}

function extractSocialsFromHtml(html: string): SocialLinks | null {
    const urls: string[] = [];
    for (const match of html.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)) {
        urls.push(match[1]);
    }
    return extractSocialsFromUrls(urls);
}

function mergeProfileStore(record: ProfessionalRecord, proProfile: Record<string, unknown>): void {
    if (!Object.keys(proProfile).length) return;

    const projectsCount = num(proProfile.projectsCount);
    if (projectsCount !== null) record.projectCount = projectsCount;

    const licence = asRec(proProfile.license);
    if (Object.keys(licence).length) {
        const info: LicenseInfo = {
            number: str(licence.licenseNum),
            type: str(licence.licenseType),
            issuedBy: str(licence.issueBy),
            businessName: str(licence.businessName),
            status: str(licence.licenseStatus),
        };
        record.licenseInfo = info;
        record.licenseNumber = record.licenseNumber ?? info.number;
    }

    const standouts = asRec(proProfile.standouts);
    const standoutBadges = strArr(asArr(standouts.profileBadges).map((badge) => asRec(badge).title));
    if (standoutBadges.length) record.standouts = standoutBadges;

    const merits = asRec(proProfile.merits);
    const meritBadges = strArr(asArr(merits.meritProfileBadges).map((badge) => asRec(badge).title));
    if (meritBadges.length) record.merits = meritBadges;

    mergeProfessionalRecord(record, asRec(asRec(proProfile.user).professional));
}

function mergeProjects(record: ProfessionalRecord, projectStore: Record<string, unknown>): void {
    const projects = Object.values(projectStore).map(asRec);
    if (!projects.length) return;
    // Only a fallback: a profile page lists a fixed window of projects, so the
    // authoritative count from the professional's own record wins when present.
    if (record.projectCount === null) record.projectCount = projects.length;
}

// ── Reviews ─────────────────────────────────────────────────────────────────

/**
 * Reviews published on the professional's own record. The profile page carries
 * a featured review and the most recent review; both are exported as rows.
 */
export function parseReviews(
    html: string,
    proId: string | null,
    proName: string | null,
    profileUrl: string | null,
    maxReviews: number,
): ReviewRecord[] {
    const reviews: ReviewRecord[] = [];
    const stores = readStores(readListingPayload(html));
    if (!stores) return reviews;

    const userId = Object.keys(stores.ProfessionalStore)[0];
    if (!userId) return reviews;
    const pro = asRec(stores.ProfessionalStore[userId]);

    const push = (id: string, snippet: ReviewSnippet | null, label: string): void => {
        if (!snippet || (!snippet.text && !snippet.author)) return;
        reviews.push({
            featureType: 'reviews',
            reviewId: `${id}_${proId ?? 'unknown'}`,
            proId,
            proName,
            profileUrl,
            authorName: snippet.author,
            rating: null,
            text: snippet.text,
            publishedAt: null,
            projectDescription: label,
            ownerResponse: null,
            scrapedAt: new Date().toISOString(),
        });
    };

    push('featured', reviewSnippetFrom(pro.featuredReview, 'text', 'rawReview'), 'Featured review');
    push('recent', reviewSnippetFrom(pro.mostRecentReview, 'body', 'user'), 'Most recent review');

    return maxReviews > 0 ? reviews.slice(0, maxReviews) : reviews;
}

/** Distinct professional profile addresses referenced by a listing. */
export function extractProfileUrls(html: string): string[] {
    const urls = new Set<string>();
    for (const match of html.matchAll(/href=["'](\/professionals\/[^"']+)["']/gi)) {
        if (match[1].includes('pf~')) urls.add(`https://www.houzz.com${match[1]}`);
    }
    return [...urls];
}

// ── Merge helpers ───────────────────────────────────────────────────────────

/**
 * Merge profile-level fields onto a listing row. Detail values win when the
 * listing had nothing, so the row only ever gains information.
 */
export function mergeProfessionalDetails(target: ProfessionalRecord, detailed: ProfessionalRecord): void {
    if (str(detailed.name) && !target.name) target.name = detailed.name;
    if (detailed.phone) target.phone = detailed.phone;
    if (detailed.website) target.website = detailed.website;
    if (detailed.description && !target.description) target.description = detailed.description;
    if (detailed.category && !target.category) target.category = detailed.category;
    if (detailed.contactName && !target.contactName) target.contactName = detailed.contactName;
    if (detailed.licenseNumber && !target.licenseNumber) target.licenseNumber = detailed.licenseNumber;
    if (!target.licenseInfo) target.licenseInfo = detailed.licenseInfo;
    if (detailed.costEstimate && !target.costEstimate) target.costEstimate = detailed.costEstimate;
    if (detailed.thumbnail && !target.thumbnail) target.thumbnail = detailed.thumbnail;
    if (detailed.rating !== null && target.rating === null) target.rating = detailed.rating;
    if (detailed.reviewCount !== null && target.reviewCount === null) target.reviewCount = detailed.reviewCount;
    if (detailed.verified !== null) target.verified = detailed.verified;
    if (detailed.licenseVerified !== null) target.licenseVerified = detailed.licenseVerified;

    if (detailed.address) {
        const merged: AddressRecord = {
            street: target.address?.street ?? detailed.address.street,
            city: target.address?.city ?? detailed.address.city,
            state: target.address?.state ?? detailed.address.state,
            zipCode: target.address?.zipCode ?? detailed.address.zipCode,
            country: target.address?.country ?? detailed.address.country,
        };
        applyAddress(target, merged);
    }

    if (detailed.latitude !== null) target.latitude = detailed.latitude;
    if (detailed.longitude !== null) target.longitude = detailed.longitude;

    if (detailed.services.length) target.services = detailed.services;
    if (detailed.serviceAreas.length) target.serviceAreas = detailed.serviceAreas;
    if (detailed.badges.length) target.badges = detailed.badges;
    if (detailed.standouts.length) target.standouts = detailed.standouts;
    if (detailed.merits.length) target.merits = detailed.merits;
    if (detailed.images.length) target.images = detailed.images;
    if (detailed.projectCount !== null) target.projectCount = detailed.projectCount;
    if (detailed.mostRecentReview) target.mostRecentReview = detailed.mostRecentReview;
    if (detailed.featuredReview) target.featuredReview = detailed.featuredReview;

    applySocials(target, detailed.socials);
}

/** Add newly discovered addresses to a row's contact list. */
export function mergeEmails(target: ProfessionalRecord, emails: readonly string[]): void {
    const merged = new Set<string>(target.emails);
    for (const email of emails) {
        const value = str(email)?.toLowerCase();
        if (value) merged.add(value);
    }
    target.emails = [...merged];
    target.email = target.emails[0] ?? null;
}

/** Deduplicate phone numbers, keeping the best-quality one first. */
export function uniquePhones(limit = 3, ...values: Array<string | null | undefined>): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const value of values) {
        const phone = str(value);
        if (!phone) continue;
        const key = phone.replace(/[^\d]/g, '');
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(phone);
        if (out.length >= limit) break;
    }
    return out;
}
