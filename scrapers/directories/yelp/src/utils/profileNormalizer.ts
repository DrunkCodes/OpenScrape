import type { AddressObject, BusinessProfileCore, PartialBusinessProfile } from '../types.js';

type ProfileScoreField = keyof Omit<BusinessProfileCore, 'dataCompletenessScore'>;

const COMPLETENESS_WEIGHTS: Array<{ key: ProfileScoreField; weight: number }> = [
    { key: 'name', weight: 10 },
    { key: 'phone', weight: 12 },
    { key: 'phoneE164', weight: 3 },
    { key: 'website', weight: 10 },
    { key: 'websiteFinal', weight: 5 },
    { key: 'email', weight: 8 },
    { key: 'rating', weight: 8 },
    { key: 'reviewCount', weight: 6 },
    { key: 'priceRange', weight: 3 },
    { key: 'primaryCategory', weight: 5 },
    { key: 'address', weight: 10 },
    { key: 'coordinates', weight: 5 },
    { key: 'imageUrl', weight: 4 },
    { key: 'description', weight: 4 },
    { key: 'isClaimed', weight: 3 },
    { key: 'bizId', weight: 2 },
    { key: 'encBizId', weight: 2 },
];

function isPopulated(value: unknown): boolean {
    if (value === null || value === undefined) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    if (typeof value === 'number') return !Number.isNaN(value);
    if (typeof value === 'boolean') return true;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'object') {
        const obj = value as Record<string, unknown>;
        if ('formatted' in obj) {
            return isPopulated(obj.formatted) || Object.values(obj).some(isPopulated);
        }
        return Object.values(obj).some(isPopulated);
    }
    return false;
}

/** Compute 0–100 completeness score from populated profile fields. */
export function computeDataCompletenessScore(
    profile: Partial<Omit<BusinessProfileCore, 'dataCompletenessScore'>>,
): number {
    let earned = 0;
    let total = 0;

    for (const { key, weight } of COMPLETENESS_WEIGHTS) {
        total += weight;
        if (key === 'address' || key === 'coordinates') {
            if (isPopulated(profile[key])) earned += weight;
            continue;
        }
        if (isPopulated(profile[key])) earned += weight;
    }

    if (profile.categories && profile.categories.length > 1) {
        earned += 2;
        total += 2;
    }

    if (total === 0) return 0;
    return Math.min(100, Math.round((earned / total) * 100));
}

function normalizeAddress(raw: Partial<AddressObject> | null | undefined): AddressObject | null {
    if (!raw) return null;
    const address: AddressObject = {
        street: raw.street?.trim() || null,
        city: raw.city?.trim() || null,
        state: raw.state?.trim() || null,
        zip: raw.zip?.trim() || null,
        country: raw.country?.trim() || null,
        formatted: raw.formatted?.trim() || null,
    };
    if (!Object.values(address).some(Boolean)) return null;
    if (!address.formatted) {
        const parts = [address.street, address.city, address.state, address.zip, address.country].filter(Boolean);
        address.formatted = parts.length ? parts.join(', ') : null;
    }
    return address;
}

/** Build a canonical BusinessProfileCore from partial scrape data. */
export function buildBusinessProfileCore(partial: PartialBusinessProfile): BusinessProfileCore {
    const address = normalizeAddress(partial.address);
    const categories = (partial.categories ?? []).map((c) => c.trim()).filter(Boolean);
    const primaryCategory =
        partial.primaryCategory?.trim() ||
        (categories.length ? categories[0] : null);

    const core: Omit<BusinessProfileCore, 'dataCompletenessScore'> = {
        name: partial.name?.trim() || 'Unknown',
        bizId: partial.bizId?.trim() || null,
        encBizId: partial.encBizId?.trim() || null,
        url: partial.url?.trim() || '',
        yelpProfileUrl: partial.yelpProfileUrl?.trim() || partial.url?.trim() || null,
        phone: partial.phone?.trim() || null,
        phoneE164: partial.phoneE164?.trim() || null,
        website: partial.website?.trim() || null,
        websiteFinal: partial.websiteFinal?.trim() || null,
        email: partial.email?.trim() || null,
        emailSource: partial.emailSource ?? null,
        rating: partial.rating ?? null,
        reviewCount: partial.reviewCount ?? null,
        priceRange: partial.priceRange?.trim() || null,
        categories,
        primaryCategory,
        description: partial.description?.trim() || null,
        address,
        neighborhood: partial.neighborhood?.trim() || address?.city || null,
        city: partial.city?.trim() || address?.city || null,
        state: partial.state?.trim() || address?.state || null,
        zip: partial.zip?.trim() || address?.zip || null,
        country: partial.country?.trim() || address?.country || null,
        coordinates: partial.coordinates ?? null,
        isClaimed: partial.isClaimed ?? null,
        isClosed: partial.isClosed ?? null,
        imageUrl: partial.imageUrl?.trim() || null,
    };

    return {
        ...core,
        dataCompletenessScore: computeDataCompletenessScore(core),
    };
}
