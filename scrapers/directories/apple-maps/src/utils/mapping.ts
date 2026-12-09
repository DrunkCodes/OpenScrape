export interface RawComponent {
    type: string;
    value?: Array<Record<string, any>>;
    attribution?: Record<string, any>;
}

export interface RawPlace {
    muid?: string;
    component?: RawComponent[];
    mapsId?: Array<{ shardedId?: { muid?: string; resultProviderId?: number } }>;
}

export interface PlaceExtracted {
    placeId: string;
    name: string;
    category: string;
    categories: string[];
    address: string;
    street?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
    countryCode?: string;
    phone?: string;
    website?: string;
    latitude?: number;
    longitude?: number;
    rating?: number | null;
    ratingFormatted?: string;
    reviewCount?: number | null;
    ratingProvider?: string;
    priceDescription?: string;
    permanentlyClosed?: boolean;
    hours?: Array<{ day: string; open: string; close: string }>;
    amenities?: string[];
    about?: string;
    reviews?: Array<{ author?: string; rating?: number; text?: string; date?: string; url?: string }>;
    appleMapsUrl?: string;
    emails?: string[];
    socials?: string[];
}

function formatDay(day: string): string {
    return day.charAt(0) + day.slice(1).toLowerCase();
}

function secondsToTimeStr(secs: number): string {
    const hours = Math.floor(secs / 3600);
    const mins = Math.floor((secs % 3600) / 60);
    const h12 = hours % 12 === 0 ? 12 : hours % 12;
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const mStr = mins < 10 ? `0${mins}` : `${mins}`;
    return `${h12}:${mStr} ${ampm}`;
}

export function extractPlaceData(place: RawPlace): PlaceExtracted | null {
    if (!place) return null;

    const components = place.component || [];
    const byType: Record<string, any> = {};
    for (const c of components) {
        if (c.value && c.value.length > 0) {
            byType[c.type] = c.value[0];
        }
    }

    const entity = byType.COMPONENT_TYPE_ENTITY?.entity;
    const addressObj = byType.COMPONENT_TYPE_ADDRESS_OBJECT?.addressObject;
    const ratingObj = byType.COMPONENT_TYPE_RATING?.rating;
    const ratingComp = components.find((c) => c.type === 'COMPONENT_TYPE_RATING');
    const hoursObj = byType.COMPONENT_TYPE_BUSINESS_HOURS?.businessHours;
    const placeInfo = byType.COMPONENT_TYPE_PLACE_INFO?.placeInfo;
    const amenitiesObj = byType.COMPONENT_TYPE_AMENITIES?.amenities;
    const aboutObj = byType.COMPONENT_TYPE_ABOUT?.about;
    const reviewComp = components.filter((c) => c.type === 'COMPONENT_TYPE_REVIEW');
    const priceObj = byType.COMPONENT_TYPE_PRICE_DESCRIPTION;

    const muid = place.muid || place.mapsId?.[0]?.shardedId?.muid || entity?.brandMuid || '';
    const name = entity?.name?.[0]?.stringValue || entity?.spokenName?.[0]?.stringValue || '';
    if (!name && !muid) return null;

    // Categories
    const categories: string[] = [];
    if (Array.isArray(entity?.localizedCategory)) {
        for (const cat of entity.localizedCategory) {
            const val = cat.localizedName?.[0]?.stringValue;
            if (val && !categories.includes(val)) categories.push(val);
        }
    }
    const primaryCategory = categories[categories.length - 1] || categories[0] || 'Local Business';

    // Address
    const structured = addressObj?.address?.structuredAddress;
    const addressLines: string[] = addressObj?.formattedAddressLines || addressObj?.address?.formattedAddressLine || [];
    const formattedAddress = addressLines.join(', ') || addressObj?.shortAddress || '';
    const street = structured?.fullThoroughfare || structured?.thoroughfare || '';
    const city = structured?.locality || addressObj?.getDisplayLocality || '';
    const state = structured?.administrativeAreaCode || structured?.administrativeArea || '';
    const postalCode = structured?.postCode || '';
    const country = structured?.country || addressObj?.countryName || '';
    const countryCode = structured?.countryCode || '';

    // Contact
    const phone = entity?.phoneNumberFormatted || entity?.telephone || '';
    const website = entity?.url || '';

    // Coordinates
    const lat = placeInfo?.center?.lat ?? placeInfo?.enhancedCenter?.lat;
    const lng = placeInfo?.center?.lng ?? placeInfo?.enhancedCenter?.lng;

    // Ratings
    const ratingScore = typeof ratingObj?.score === 'number' ? ratingObj.score : null;
    const reviewCount = typeof ratingObj?.numRatingsUsedForScore === 'number' ? ratingObj.numRatingsUsedForScore : null;
    const ratingFormatted = ratingObj?.ratingsFormatted || (ratingScore !== null ? `${ratingScore}` : undefined);
    const ratingProvider = ratingComp?.attribution?.displayName || 'Apple Maps';

    // Price description
    let priceDescription: string | undefined;
    if (priceObj?.priceDescription?.priceDescription) {
        priceDescription = priceObj.priceDescription.priceDescription;
    }

    // Opening Hours
    const hours: Array<{ day: string; open: string; close: string }> = [];
    if (Array.isArray(hoursObj?.weeklyHours)) {
        for (const wh of hoursObj.weeklyHours) {
            const days: string[] = Array.isArray(wh.day) ? wh.day : [];
            const timeRanges = Array.isArray(wh.timeRange) ? wh.timeRange : [];
            for (const d of days) {
                for (const tr of timeRanges) {
                    const openSec = tr.from ?? 0;
                    const toSec = tr.to ?? 86400;
                    hours.push({
                        day: formatDay(d),
                        open: secondsToTimeStr(openSec),
                        close: secondsToTimeStr(toSec),
                    });
                }
            }
        }
    } else if (Array.isArray(hoursObj?.calendar)) {
        for (const cal of hoursObj.calendar) {
            const days: string[] = Array.isArray(cal.days) ? cal.days : [];
            const timeRanges = Array.isArray(cal.timeRanges) ? cal.timeRanges : [];
            for (const d of days) {
                for (const tr of timeRanges) {
                    const openSec = tr.from ?? 0;
                    const toSec = tr.to ?? 86400;
                    hours.push({
                        day: formatDay(d),
                        open: secondsToTimeStr(openSec),
                        close: secondsToTimeStr(toSec),
                    });
                }
            }
        }
    }

    // Amenities
    const amenities: string[] = [];
    if (Array.isArray(amenitiesObj?.amenityV2)) {
        for (const am of amenitiesObj.amenityV2) {
            if (am.amenityPresent) {
                const label = am.name?.[0]?.stringValue;
                if (label && !amenities.includes(label)) amenities.push(label);
            }
        }
    }

    // About text
    let about: string | undefined;
    if (Array.isArray(aboutObj?.text) && aboutObj.text[0]?.stringValue) {
        about = aboutObj.text[0].stringValue;
    }

    // Reviews
    const reviews: Array<{ author?: string; rating?: number; text?: string; date?: string; url?: string }> = [];
    for (const rc of reviewComp) {
        const rev = rc.value?.[0]?.review;
        if (rev) {
            const snippet = rev.snippet?.[0]?.stringValue;
            const author = rev.reviewer?.name;
            const score = rev.rating?.score;
            const viewUrl = rev.viewReviewActionUrl;
            reviews.push({
                author,
                rating: score,
                text: snippet,
                url: viewUrl,
            });
        }
    }

    const appleMapsUrl = muid ? `https://maps.apple.com/place?place-id=${muid}` : undefined;

    return {
        placeId: String(muid),
        name,
        category: primaryCategory,
        categories,
        address: formattedAddress,
        street: street || undefined,
        city: city || undefined,
        state: state || undefined,
        postalCode: postalCode || undefined,
        country: country || undefined,
        countryCode: countryCode || undefined,
        phone: phone || undefined,
        website: website || undefined,
        latitude: lat,
        longitude: lng,
        rating: ratingScore,
        ratingFormatted,
        reviewCount,
        ratingProvider,
        priceDescription,
        hours: hours.length ? hours : undefined,
        amenities: amenities.length ? amenities : undefined,
        about,
        reviews: reviews.length ? reviews : undefined,
        appleMapsUrl,
    };
}
