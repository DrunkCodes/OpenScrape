// ============================================================================
// Parse Search Results - Extract lawyer cards from listing pages
// ============================================================================

import * as cheerio from 'cheerio';
import type { LawyerRecord } from '../types.js';

/**
 * Parse listing HTML and extract lawyer data. Tries structured data first
 * (JSON-LD, embedded app state), then falls back to HTML cards.
 */
export function parseSearchResults(
    html: string,
    sourceUrl: string,
    practiceArea: string,
    location: string,
): LawyerRecord[] {
    const $ = cheerio.load(html);
    const now = new Date().toISOString();

    // 1) JSON-LD structured data
    const jsonLd = extractJsonLd($, sourceUrl, practiceArea, location, now);
    if (jsonLd.length > 0) return dedupe(jsonLd);

    // 2) Embedded app-state JSON
    const embedded = extractEmbeddedJson($, sourceUrl, practiceArea, location, now);
    if (embedded.length > 0) return dedupe(embedded);

    // 3) HTML cards — profile links, then card containers
    const results: LawyerRecord[] = [];

    $("a[href*='/attorneys/']").each((_, element) => {
        const $el = $(element);
        const href = $el.attr('href') || '';
        const name = $el.text().trim();

        if (!name || name.length < 2) return;

        const profileUrl = href.startsWith('http') ? href : `https://www.avvo.com${href}`;
        const phone = extractNearbyPhone($, $el);
        const rating = extractNearbyRating($, $el);
        const firmName = extractNearbyFirm($, $el);
        const avvoId = avvoIdFromUrl(profileUrl);
        const locationParts = extractLocationFromUrl(profileUrl);

        results.push({
            featureType: 'search',
            type: 'attorney',
            name: cleanName(name),
            profileUrl,
            avvoId,
            phone: phone || null,
            firmName: firmName || null,
            city: locationParts?.city ?? null,
            state: locationParts?.state ?? null,
            rating: rating ?? null,
            searchPracticeArea: practiceArea,
            searchLocation: location,
            scrapedAt: now,
            enriched: false,
            source: sourceUrl,
        });
    });

    if (results.length === 0) {
        const cardSelectors = [
            '.lawyer-card',
            '.attorney-card',
            '.search-result-item',
            '[data-attorney]',
            '.v-lawyer-card',
            '.lawyer-listing',
        ];

        for (const selector of cardSelectors) {
            if (results.length > 0) break;

            $(selector).each((_, element) => {
                const $card = $(element);
                const nameEl = $card.find("h2, h3, .name, .lawyer-name, [class*='name']").first();
                const name = nameEl.text().trim();
                if (!name) return;

                const linkEl = $card.find("a[href*='/attorneys/']").first();
                const href = linkEl.attr('href') || '';
                const profileUrl = href.startsWith('http') ? href : `https://www.avvo.com${href}`;

                const phone =
                    $card.find('[class*="phone"], [class*="contact"], a[href^="tel:"]').first().text().trim() ||
                    $card.find('a[href^="tel:"]').attr('href')?.replace('tel:', '') ||
                    undefined;

                const ratingText = $card.find('[class*="rating"], [class*="score"], [class*="stars"]').first().text().trim();
                const ratingMatch = ratingText.match(/(\d+\.?\d*)/);
                const rating = ratingMatch ? parseFloat(ratingMatch[1]) : undefined;

                const firmName = $card.find('[class*="firm"], [class*="company"], [class*="practice"]').first().text().trim() || undefined;

                const idMatch = profileUrl.match(/\/attorneys\/(\d+)-/);
                const avvoId = idMatch ? idMatch[1] : undefined;

                results.push({
                    featureType: 'search',
                    type: 'attorney',
                    name: cleanName(name),
                    profileUrl,
                    avvoId,
                    phone: phone || null,
                    firmName: firmName || null,
                    rating: rating ?? null,
                    searchPracticeArea: practiceArea,
                    searchLocation: location,
                    scrapedAt: now,
                    enriched: false,
                    source: sourceUrl,
                });
            });
        }
    }

    return dedupe(results);
}

function extractJsonLd(
    $: cheerio.CheerioAPI,
    sourceUrl: string,
    practiceArea: string,
    location: string,
    now: string,
): LawyerRecord[] {
    const results: LawyerRecord[] = [];

    $('script[type="application/ld+json"]').each((_, element) => {
        try {
            const data = JSON.parse($(element).html() || '');

            const handlePerson = (person: Record<string, unknown>) => {
                const name = (person.name as string) || 'Unknown';
                const workplace = person.worksFor as
                    | { name?: string; address?: Record<string, string> }
                    | undefined;
                const address = workplace?.address ?? {};
                const profileUrl =
                    (person.url as string) || (person['@id'] as string) || sourceUrl;

                results.push({
                    featureType: 'search',
                    type: 'attorney',
                    name,
                    profileUrl,
                    avvoId: avvoIdFromUrl(profileUrl),
                    phone: (person.telephone as string) || null,
                    email: (person.email as string) || null,
                    // The practice record often just repeats the lawyer's own name
                    // for a solo office — that is not a firm name.
                    firmName: firmNameOrNull(workplace?.name, name),
                    imageUrl: imageUrlOf(person.image),
                    city: address.addressLocality || null,
                    state: address.addressRegion || null,
                    searchPracticeArea: practiceArea,
                    searchLocation: location,
                    scrapedAt: now,
                    enriched: false,
                    source: sourceUrl,
                });
            };

            if (data['@type'] === 'Person' || data['@type'] === 'Attorney') {
                handlePerson(data);
            }
            if (data['@type'] === 'ItemList' && Array.isArray(data.itemListElement)) {
                for (const item of data.itemListElement) {
                    const person = item.item || item;
                    if (person['@type'] === 'Person' || person['@type'] === 'Attorney') {
                        handlePerson(person);
                    }
                }
            }
        } catch {
            // Skip invalid JSON-LD
        }
    });

    return results;
}

function extractEmbeddedJson(
    $: cheerio.CheerioAPI,
    sourceUrl: string,
    practiceArea: string,
    location: string,
    now: string,
): LawyerRecord[] {
    const results: LawyerRecord[] = [];

    const nextDataScript = $('script#__NEXT_DATA__').html();
    if (nextDataScript) {
        try {
            const nextData = JSON.parse(nextDataScript);
            const lawyers = extractLawyersFromObject(nextData);
            for (const lawyer of lawyers) {
                results.push({
                    featureType: 'search',
                    type: 'attorney',
                    name: lawyer.name || 'Unknown',
                    profileUrl: lawyer.profileUrl || lawyer.url || sourceUrl,
                    avvoId: lawyer.avvoId || lawyer.id,
                    phone: lawyer.phone || lawyer.telephone || null,
                    website: lawyer.website || null,
                    firmName: lawyer.firmName || lawyer.firm || null,
                    rating: lawyer.rating || lawyer.avvoRating || null,
                    reviewCount: lawyer.reviewCount ?? null,
                    city: lawyer.city || null,
                    state: lawyer.state || null,
                    searchPracticeArea: practiceArea,
                    searchLocation: location,
                    scrapedAt: now,
                    enriched: false,
                    source: sourceUrl,
                });
            }
        } catch {
            // Skip invalid JSON
        }
    }

    if (results.length === 0) {
        $('script:not([src])').each((_, element) => {
            const content = $(element).html() || '';
            if (!content.includes('window.__APOLLO_STATE__')) return;
            try {
                const jsonMatch = content.match(/(?:window\.__APOLLO_STATE__\s*=\s*|JSON\.parse\(')(.+?)(?:'\)|;)/);
                if (!jsonMatch) return;
                const data = JSON.parse(jsonMatch[1]);
                const lawyers = extractLawyersFromObject(data);
                for (const lawyer of lawyers) {
                    results.push({
                        featureType: 'search',
                        type: 'attorney',
                        name: lawyer.name || 'Unknown',
                        profileUrl: lawyer.profileUrl || sourceUrl,
                        avvoId: lawyer.avvoId || lawyer.id,
                        phone: lawyer.phone || null,
                        website: lawyer.website || null,
                        firmName: lawyer.firmName || null,
                        rating: lawyer.rating || null,
                        city: lawyer.city || null,
                        state: lawyer.state || null,
                        searchPracticeArea: practiceArea,
                        searchLocation: location,
                        scrapedAt: now,
                        enriched: false,
                        source: sourceUrl,
                    });
                }
            } catch {
                // Skip invalid JSON
            }
        });
    }

    return results;
}

function extractLawyersFromObject(
    obj: unknown,
    depth = 0,
): Array<{
    name?: string;
    profileUrl?: string;
    avvoId?: string;
    phone?: string;
    website?: string;
    firmName?: string;
    rating?: number;
    reviewCount?: number;
    city?: string;
    state?: string;
    url?: string;
    id?: string;
    telephone?: string;
    firm?: string;
    avvoRating?: number;
}> {
    if (depth > 10) return [];
    if (!obj || typeof obj !== 'object') return [];

    const results: any[] = [];

    if (
        typeof obj === 'object' &&
        obj !== null &&
        typeof (obj as Record<string, unknown>).name === 'string' &&
        ((obj as Record<string, unknown>).url || (obj as Record<string, unknown>).profileUrl)
    ) {
        const name = (obj as Record<string, unknown>).name as string;
        if (name.includes(' ') || name.length > 3) results.push(obj);
    }

    if (Array.isArray(obj)) {
        for (const item of obj) {
            results.push(...extractLawyersFromObject(item, depth + 1));
        }
    } else {
        for (const key of Object.keys(obj as Record<string, unknown>)) {
            const v = (obj as Record<string, unknown>)[key];
            if (typeof v === 'object' && v !== null) {
                results.push(...extractLawyersFromObject(v, depth + 1));
            }
        }
    }

    return results;
}

function extractNearbyPhone(_$: cheerio.CheerioAPI, $el: any): string | undefined {
    const $parent = $el.closest('.v-lawyer-card, .lawyer-card, .search-result-item, div');
    const phoneEl = $parent.find('a[href^="tel:"], [class*="phone"], [class*="contact"]').first();

    let phone = phoneEl.text().trim();
    if (!phone) {
        phone = phoneEl.attr('href')?.replace('tel:', '') || '';
    }

    return phone.match(/\d{3}[-.]?\d{3}[-.]?\d{4}/) ? phone : undefined;
}

function extractNearbyRating(_$: cheerio.CheerioAPI, $el: any): number | undefined {
    const $parent = $el.closest('.v-lawyer-card, .lawyer-card, .search-result-item, div');
    const ratingText = $parent.find('[class*="rating"], [class*="score"]').first().text().trim();
    const match = ratingText.match(/(\d+\.?\d*)/);
    return match ? parseFloat(match[1]) : undefined;
}

function extractNearbyFirm(_$: cheerio.CheerioAPI, $el: any): string | undefined {
    const $parent = $el.closest('.v-lawyer-card, .lawyer-card, .search-result-item, div');
    const text = $parent.find('[class*="firm"], [class*="company"]').first().text().trim();
    return firmNameOrNull(text, $el.text().trim()) ?? undefined;
}

/** A firm name that merely repeats the lawyer's own name is not a firm name. */
function firmNameOrNull(candidate: string | undefined, lawyerName: string): string | null {
    const firm = (candidate || '').replace(/\s+/g, ' ').trim();
    if (!firm || firm.length > 120) return null;
    if (firm.toLowerCase() === lawyerName.replace(/\s+/g, ' ').trim().toLowerCase()) return null;
    return firm;
}

function avvoIdFromUrl(url: string): string | undefined {
    const match = url.match(/-(\d{4,})\.html/);
    return match ? match[1] : undefined;
}

function imageUrlOf(image: unknown): string | null {
    if (typeof image === 'string') return image;
    if (image && typeof image === 'object') {
        const url = (image as Record<string, unknown>).url;
        if (typeof url === 'string') return url;
    }
    return null;
}

function extractLocationFromUrl(url: string): { city?: string; state?: string } | undefined {
    const match = url.match(/\/attorneys\/\d+-([a-z]{2})-/);
    if (match) {
        return { state: match[1].toUpperCase() };
    }
    return undefined;
}

function cleanName(name: string): string {
    return name
        .replace(/\s+/g, ' ')
        .replace(/^\s+|\s+$/g, '')
        .replace(/\s*,\s*Esq\.?\s*/i, '')
        .replace(/\s*,\s*Jr\.?\s*/i, '');
}

function dedupe(results: LawyerRecord[]): LawyerRecord[] {
    const seen = new Set<string>();
    return results.filter((r) => {
        const key = (r.profileUrl || r.name || '').toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}
