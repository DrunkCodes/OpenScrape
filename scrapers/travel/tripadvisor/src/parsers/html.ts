/** Parse Tripadvisor HTML pages into structured records. */
import type { FoodEstablishment, Hotel, ItemList, LocalBusiness, PageJsonLd } from './jsonld.js';
import type { Category } from '../types.js';

export interface ParsedReview {
    author: string | null;
    authorLocation: string | null;
    authorContributions: number | null;
    rating: number | null;
    title: string | null;
    text: string | null;
    date: string | null;
    tripType: string | null;
    helpfulVotes: number | null;
}

function* jsonLdBlocks(html: string): Generator<PageJsonLd> {
    const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(html)) !== null) {
        try {
            const parsed = JSON.parse(match[1]) as PageJsonLd | PageJsonLd[];
            if (Array.isArray(parsed)) {
                for (const entry of parsed) yield entry;
            } else {
                yield parsed;
            }
        } catch {
            /* skip malformed block */
        }
    }
}

function firstOfType<T extends PageJsonLd>(html: string, type: string): T | null {
    for (const block of jsonLdBlocks(html)) {
        if (block && (block as PageJsonLd)['@type'] === type) return block as T;
    }
    return null;
}

export function parseItemList(html: string): ItemList | null {
    for (const block of jsonLdBlocks(html)) {
        if (block && (block as PageJsonLd)['@type'] === 'ItemList') {
            return block as ItemList;
        }
    }
    return null;
}

export function parseFoodEstablishment(html: string): FoodEstablishment | null {
    return firstOfType<FoodEstablishment>(html, 'FoodEstablishment') ?? firstOfType<FoodEstablishment>(html, 'Restaurant');
}

export function parseHotel(html: string): Hotel | null {
    return firstOfType<Hotel>(html, 'Hotel');
}

export function parseLodgingBusiness(html: string): Hotel | null {
    return firstOfType<Hotel>(html, 'LodgingBusiness');
}

export function parseLocalBusiness(html: string): LocalBusiness | null {
    return firstOfType<LocalBusiness>(html, 'LocalBusiness');
}

export function detectCategory(url: string): Category | null {
    if (/Restaurant_Review|Restaurants-/.test(url)) return 'restaurant';
    if (/Hotel_Review|Hotels-/.test(url)) return 'hotel';
    if (/Attraction_Review|Attractions-/.test(url)) return 'attraction';
    return null;
}

export function extractIds(url: string): { geoId: string | null; placeId: string | null; offset: number } {
    const geoMatch = url.match(/[gG](\d+)/);
    const placeMatch = url.match(/[dD](\d+)/);
    const offsetMatch = url.match(/[oO][aRr](\d+)/);
    return {
        geoId: geoMatch ? geoMatch[1] : null,
        placeId: placeMatch ? placeMatch[1] : null,
        offset: offsetMatch ? Number.parseInt(offsetMatch[1], 10) : 0,
    };
}

export function addressToString(addr: FoodEstablishment['address']): string | null {
    if (!addr) return null;
    const parts = [addr.streetAddress, addr.addressLocality, addr.addressRegion, addr.postalCode];
    const country = typeof addr.addressCountry === 'string' ? addr.addressCountry : addr.addressCountry?.name;
    if (country) parts.push(country);
    return parts.filter(Boolean).join(', ') || null;
}

export function addressCountry(addr: FoodEstablishment['address']): string | null {
    if (!addr) return null;
    return typeof addr.addressCountry === 'string' ? addr.addressCountry : addr.addressCountry?.name ?? null;
}

export function ratingToNumber(value: string | number | undefined | null): number | null {
    if (value === undefined || value === null) return null;
    const n = typeof value === 'number' ? value : Number.parseFloat(value);
    return Number.isFinite(n) ? n : null;
}

export function cuisineList(value: string | string[] | undefined): string[] {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
}

/** Parse review cards from a business detail page. */
export function parseReviews(html: string): ParsedReview[] {
    const reviews: ParsedReview[] = [];
    const parts = html.split('data-automation="reviewCard"');
    for (let i = 1; i < parts.length; i += 1) {
        const chunk = parts[i];
        const endIdx = chunk.indexOf('data-automation="reviewCard"');
        const section = endIdx > -1 ? chunk.slice(0, endIdx) : chunk.slice(0, 8000);
        const stripped = section.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

        const authorMatch = section.match(/href="\/Profile\/([^"]+)"/);
        const author = authorMatch ? decodeURIComponent(authorMatch[1]) : null;

        const contributionsMatch = stripped.match(/(\d+)\s+contributions/);
        const authorContributions = contributionsMatch ? Number.parseInt(contributionsMatch[1], 10) : null;

        const authorLocMatch = stripped.match(/([a-zA-Z\s]+)\s+\d+\s+contributions/);
        const authorLocation = authorLocMatch ? authorLocMatch[1].trim() : null;

        const ratingMatch = stripped.match(/(\d+)\s+of\s+5\s+bubbles/);
        const rating = ratingMatch ? Number.parseInt(ratingMatch[1], 10) : null;

        const afterBubbles = stripped.indexOf('bubbles');
        const reviewSection = afterBubbles > -1 ? stripped.slice(afterBubbles + 7) : stripped;

        const dateMatch = reviewSection.match(/([A-Z][a-z]+\s+\d{4})(?:\s*•\s*([A-Za-z\s]+?))?\s+([A-Z])/);
        let title: string | null = null;
        let date: string | null = null;
        let tripType: string | null = null;

        if (dateMatch) {
            const beforeDate = reviewSection.slice(0, dateMatch.index).trim();
            title = beforeDate.split(/\s{2,}/).pop()?.trim() || beforeDate.trim() || null;
            date = dateMatch[1];
            tripType = dateMatch[2]?.trim() || null;
        }

        const afterDateIdx = reviewSection.indexOf(date ?? '');
        let text: string | null = null;
        if (afterDateIdx > -1) {
            const afterDate = reviewSection.slice(afterDateIdx + (date?.length ?? 0));
            const readMoreIdx = afterDate.indexOf('Read more');
            text = (readMoreIdx > -1 ? afterDate.slice(0, readMoreIdx) : afterDate.slice(0, 1000)).trim();
            if (tripType && text.startsWith(tripType)) {
                text = text.slice(tripType.length).trim();
            }
        }

        const helpfulMatch = stripped.match(/(\d+)\s+helpful/);
        const helpfulVotes = helpfulMatch ? Number.parseInt(helpfulMatch[1], 10) : null;

        reviews.push({
            author,
            authorLocation,
            authorContributions,
            rating,
            title: title || null,
            text: text || null,
            date: date || null,
            tripType: tripType || null,
            helpfulVotes,
        });
    }
    return reviews;
}
