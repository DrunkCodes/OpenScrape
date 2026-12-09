/** Turn a market page into the businesses it lists. */
import type { Category } from '../types.js';
import { parseItemList } from './html.js';
import type { BusinessLike, FoodEstablishment, Hotel, LocalBusiness } from './jsonld.js';

/** Path prefix used by each category's business pages. */
const CATEGORY_PREFIX: Record<Category, string> = {
    restaurant: 'Restaurant_Review',
    hotel: 'Hotel_Review',
    attraction: 'Attraction_Review',
};

/** A business found on a market page — either structured or from its link. */
export type ListingEntry =
    | { key: string; item: BusinessLike; link?: undefined }
    | { key: string; item?: undefined; link: { name: string | null; url: string } };

/**
 * Finds the businesses on a market page. Pages normally carry a structured list;
 * when they do not, the business links on the page are used instead, so a market
 * is never reported as empty just because one page shape is missing.
 */
export function parseListingEntries(body: string, category: Category): ListingEntry[] {
    const structured: BusinessLike[] = (parseItemList(body)?.itemListElement ?? [])
        .map((element) => element.item)
        .filter((item): item is FoodEstablishment | Hotel | LocalBusiness => Boolean(item));

    if (structured.length) {
        return structured.map((item, index) => ({
            key: item['@id'] ?? item.url ?? item.name ?? `entry-${index}`,
            item,
        }));
    }

    return linkEntries(body, category);
}

/** Business links on a page, in page order, de-duplicated by business id. */
function linkEntries(body: string, category: Category): ListingEntry[] {
    const prefix = CATEGORY_PREFIX[category];
    const pattern = new RegExp(
        `href="(?:https://www\\.tripadvisor\\.com)?/(${prefix}-g\\d+-d\\d+-Reviews-(?:or\\d+-)?([^"]+?)\\.html)`,
        'g',
    );

    const seen = new Set<string>();
    const slugs: { key: string; url: string; slug: string }[] = [];

    for (const match of body.matchAll(pattern)) {
        const url = `/${match[1]}`;
        const id = match[1].match(/-d(\d+)-/)?.[1] ?? match[1];
        if (seen.has(id)) continue;
        seen.add(id);
        slugs.push({ key: id, url, slug: match[2] });
    }

    const marketSuffix = commonTrailingPart(slugs.map((entry) => entry.slug));
    return slugs.map((entry) => ({
        key: entry.key,
        link: { name: nameFromSlug(entry.slug, marketSuffix), url: entry.url },
    }));
}

/** The trailing part shared by most slugs, which is the market name itself. */
function commonTrailingPart(slugs: string[]): string | null {
    const counts = new Map<string, number>();
    for (const slug of slugs) {
        const index = slug.lastIndexOf('-');
        if (index <= 0) continue;
        const tail = slug.slice(index + 1);
        counts.set(tail, (counts.get(tail) ?? 0) + 1);
    }

    let best: string | null = null;
    let bestCount = 0;
    for (const [tail, count] of counts) {
        if (count > bestCount) {
            best = tail;
            bestCount = count;
        }
    }

    if (best && bestCount >= Math.max(2, Math.ceil(slugs.length * 0.5))) return best;
    return null;
}

/** `Central_Park-New_York_City_New_York` → `Central Park`. */
function nameFromSlug(slug: string, marketSuffix: string | null): string | null {
    let work = slug;
    if (marketSuffix && work.endsWith(`-${marketSuffix}`)) {
        work = work.slice(0, work.length - marketSuffix.length - 1);
    }
    const name = work.replace(/[_-]+/g, ' ').trim();
    return name || null;
}
