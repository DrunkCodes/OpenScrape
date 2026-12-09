import * as cheerio from 'cheerio';
import type { PropertyResult, PropertyAddress, PropertyType, ListingStatus, AgentSummary } from '../types.js';

const TYPE_MAP: Record<string, PropertyType> = {
    'Single Family': 'house',
    'Condo': 'condo',
    'Condominium': 'condo',
    'Townhouse': 'townhouse',
    'Townhome': 'townhouse',
    'Land': 'land',
    'Multi-Family': 'multi-family',
    'Lots and Land': 'land',
    'Manufactured': 'other',
    'Mobile': 'other',
};

const STATUS_MAP: Record<string, ListingStatus> = {
    'For Sale': 'for-sale',
    'For Rent': 'for-rent',
    'Pending': 'pending',
    'Contingent': 'contingent',
    'Sold': 'sold',
    'New Construction': 'for-sale',
};

export function parsePropertySearchResults(html: string): PropertyResult[] {
    const $ = cheerio.load(html);
    const results: PropertyResult[] = [];

    const jsonResults = extractFromEmbeddedJson($);
    if (jsonResults.length > 0) return jsonResults;

    const cards = $('[data-testid="card-wrapper"], .BasePropertyCard, [class*="PropertyCard"], [class*="HomeCard"]');
    cards.each((_, el) => {
        const card = $(el);
        const result = parsePropertyCard($, card);
        if (result) results.push(result);
    });

    if (results.length === 0) {
        $('article, [role="listitem"], .BaseResult').each((_, el) => {
            const card = $(el);
            const result = parsePropertyCard($, card);
            if (result) results.push(result);
        });
    }

    return results;
}

function extractFromEmbeddedJson($: cheerio.CheerioAPI): PropertyResult[] {
    const results: PropertyResult[] = [];

    const nextDataScript = $('#__NEXT_DATA__').html();
    if (nextDataScript) {
        try {
            const data = JSON.parse(nextDataScript);
            const searchResults = findSearchResults(data);
            if (searchResults) {
                for (const item of searchResults) {
                    const mapped = mapApiProperty(item);
                    if (mapped) results.push(mapped);
                }
            }
        } catch { /* ignore */ }
    }

    $('script[type="application/json"]').each((_, el) => {
        try {
            const data = JSON.parse($(el).html() ?? '');
            const searchResults = findSearchResults(data);
            if (searchResults) {
                for (const item of searchResults) {
                    const mapped = mapApiProperty(item);
                    if (mapped) results.push(mapped);
                }
            }
        } catch { /* ignore */ }
    });

    return results;
}

function findSearchResults(data: Record<string, unknown>): Record<string, unknown>[] | null {
    const paths = [
        ['data', 'homeSearch', 'results'],
        ['props', 'pageProps', 'searchResults'],
        ['searchResults', 'home_search', 'results'],
        ['data', 'searchResults'],
        ['results'],
    ];

    for (const path of paths) {
        let current: any = data;
        for (const key of path) {
            if (current && typeof current === 'object' && key in current) {
                current = current[key];
            } else {
                current = null;
                break;
            }
        }
        if (Array.isArray(current) && current.length > 0) {
            return current as Record<string, unknown>[];
        }
    }

    return null;
}

function mapApiProperty(item: Record<string, unknown>): PropertyResult | null {
    try {
        const propertyId = String(item.property_id || item.propertyId || item.id || '');
        if (!propertyId) return null;

        const loc: any = item.location || item.address || {};
        const desc: any = item.description || {};
        const listAgent: any = item.list_agent || {};
        const listOffice: any = item.list_office || {};
        const lotSize: any = item.lot_size || {};
        const primaryPhoto: any = item.primary_photo || {};
        const photos: any[] = Array.isArray(item.photos) ? item.photos : [];

        const address: PropertyAddress = {
            street: String(loc.line || loc.street || loc.address || ''),
            city: String(loc.city || ''),
            state: String(loc.state || loc.state_code || ''),
            zipCode: String(loc.postal_code || loc.zip || ''),
            county: String(loc.county || ''),
            lat: typeof loc.latitude === 'number' ? loc.latitude : undefined,
            lng: typeof loc.longitude === 'number' ? loc.longitude : undefined,
        };

        const price = typeof item.list_price === 'number'
            ? item.list_price
            : typeof item.price === 'number'
                ? item.price
                : typeof item.list_price === 'string'
                    ? parseInt(item.list_price.replace(/[^0-9]/g, ''), 10)
                    : 0;

        const propType = normalizePropertyType(String(item.property_type || item.home_type || ''));
        const status = normalizeStatus(String(item.status || item.list_status || 'for-sale'));

        const beds = typeof desc.beds === 'number' ? desc.beds
            : typeof item.beds === 'number' ? item.beds : 0;
        const baths = typeof desc.baths === 'number' ? desc.baths
            : typeof item.baths === 'number' ? item.baths : 0;
        const sqft = typeof desc.sqft === 'number' ? desc.sqft
            : typeof item.sqft === 'number' ? item.sqft : 0;

        const images = photos.map((p: any) => String(p.href || p.url || '')).filter(Boolean);
        const primaryUrl = String(primaryPhoto.href || primaryPhoto || '');
        if (primaryUrl && !images.includes(primaryUrl)) images.unshift(primaryUrl);

        const agentSummary: AgentSummary | undefined = listAgent.id ? {
            agentId: String(listAgent.id || ''),
            name: String(listAgent.full_name || listAgent.name || ''),
            phone: String(listAgent.contact_number || listAgent.phone || ''),
            url: String(listAgent.href || listAgent.profile_url || ''),
            brokerage: String(listOffice.name || ''),
        } : undefined;

        return {
            featureType: 'property_search',
            propertyId,
            address,
            price,
            propertyType: propType,
            status,
            beds,
            baths,
            sqft,
            lotSize: typeof lotSize.size === 'number' ? lotSize.size : undefined,
            yearBuilt: typeof desc.year_built === 'number' ? desc.year_built : undefined,
            daysOnMarket: typeof item.list_date === 'string' ? calculateDaysOnMarket(String(item.list_date)) : undefined,
            description: typeof desc.text === 'string' ? desc.text : undefined,
            images,
            thumbnail: images[0] || undefined,
            url: item.permalink ? `https://www.realtor.com/realestateandhomes-detail/${item.permalink}` : '',
            listingAgent: agentSummary,
            brokerage: String(listOffice.name || ''),
            mlsNumber: String(item.mlsNumber || item.mls_number || item.mlsId || ''),
            scrapedAt: new Date().toISOString(),
        };
    } catch {
        return null;
    }
}

function parsePropertyCard($: cheerio.CheerioAPI, card: cheerio.Cheerio<any>): PropertyResult | null {
    try {
        const link = card.find('a[href*="/realestateandhomes-detail/"]').attr('href') ||
            card.find('a[data-testid="property-card-link"]').attr('href') || '';
        const propertyId = link.match(/M(\d+)/)?.[1] || link.split('/').pop() || '';
        if (!propertyId && !link) return null;

        const priceText = card.find('[data-testid="card-price"], [class*="price"], .listing-price, h3').first().text();
        const price = parseInt(priceText.replace(/[^0-9]/g, ''), 10) || 0;

        const statsText = card.text();
        const beds = parseInt(statsText.match(/(\d+)\s*(?:bed|br|bd)/i)?.[1] || '0', 10);
        const baths = parseInt(statsText.match(/(\d+\.?\d*)\s*(?:bath|ba)/i)?.[1] || '0', 10);
        const sqft = parseInt(statsText.replace(/,/g, '').match(/(\d+)\s*(?:sqft|sq\.?\s*ft)/i)?.[1] || '0', 10);

        const addressEl = card.find('[data-testid="property-card-addr"], [class*="address"], address').first();
        const addressText = addressEl.text().trim();
        const address = parseAddressText(addressText);

        const img = card.find('img').first().attr('src') || '';
        const typeText = card.find('[class*="property-type"], [class*="home-type"]').text();
        const propertyType = normalizePropertyType(typeText);

        return {
            featureType: 'property_search',
            propertyId,
            address,
            price,
            propertyType,
            status: 'for-sale',
            beds,
            baths,
            sqft,
            images: img ? [img] : [],
            thumbnail: img || undefined,
            url: link.startsWith('http') ? link : `https://www.realtor.com${link}`,
            scrapedAt: new Date().toISOString(),
        };
    } catch {
        return null;
    }
}

function parseAddressText(text: string): PropertyAddress {
    const parts = text.split(',').map((s) => s.trim());
    if (parts.length >= 3) {
        const street = parts[0];
        const city = parts[1];
        const stateZip = parts[2];
        const stateMatch = stateZip.match(/([A-Z]{2})\s*(\d{5})/);
        return {
            street,
            city,
            state: stateMatch?.[1] || '',
            zipCode: stateMatch?.[2] || '',
            formatted: text,
        };
    }
    return { street: text, city: '', state: '', zipCode: '', formatted: text };
}

function normalizePropertyType(text: string): PropertyType {
    for (const [key, value] of Object.entries(TYPE_MAP)) {
        if (text.toLowerCase().includes(key.toLowerCase())) return value;
    }
    return 'other';
}

function normalizeStatus(text: string): ListingStatus {
    for (const [key, value] of Object.entries(STATUS_MAP)) {
        if (text.toLowerCase().includes(key.toLowerCase())) return value;
    }
    return 'for-sale';
}

function calculateDaysOnMarket(listDate: string): number {
    const listed = new Date(listDate);
    const now = new Date();
    return Math.floor((now.getTime() - listed.getTime()) / (1000 * 60 * 60 * 24));
}