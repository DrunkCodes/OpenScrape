import * as cheerio from 'cheerio';
import type { PropertyDetail, PropertyAddress, PropertyType, ListingStatus } from '../types.js';

export function parsePropertyDetail(html: string, url: string): PropertyDetail | null {
    const $ = cheerio.load(html);

    // Try embedded JSON first
    const nextDataScript = $('#__NEXT_DATA__').html();
    if (nextDataScript) {
        try {
            const data = JSON.parse(nextDataScript);
            const detail = extractFromNextData(data, url);
            if (detail) return detail;
        } catch { /* ignore */ }
    }

    // Fallback to HTML parsing
    try {
        return parseFromHtml($, url);
    } catch {
        return null;
    }
}

function extractFromNextData(data: Record<string, unknown>, url: string): PropertyDetail | null {
    const paths = [
        ['props', 'pageProps', 'property'],
        ['props', 'pageProps', 'initialData', 'property'],
        ['data', 'property'],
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
        if (current && typeof current === 'object' && !Array.isArray(current)) {
            return mapPropertyDetail(current, url);
        }
    }
    return null;
}

function mapPropertyDetail(item: Record<string, unknown>, url: string): PropertyDetail {
    const loc: any = item.location || item.address || {};
    const desc: any = item.description || {};
    const primaryPhoto: any = item.primary_photo || {};
    const photos: any[] = Array.isArray(item.photos) ? item.photos : [];

    const address: PropertyAddress = {
        street: String(loc.line || loc.street || ''),
        city: String(loc.city || ''),
        state: String(loc.state || loc.state_code || ''),
        zipCode: String(loc.postal_code || loc.zip || ''),
        county: String(loc.county || ''),
        lat: typeof loc.latitude === 'number' ? loc.latitude : undefined,
        lng: typeof loc.longitude === 'number' ? loc.longitude : undefined,
    };

    const images = photos.map((p: any) => String(p.href || p.url || '')).filter(Boolean);
    const primaryUrl = String(primaryPhoto.href || '');
    if (primaryUrl && !images.includes(primaryUrl)) images.unshift(primaryUrl);

    return {
        featureType: 'property_details',
        propertyId: String(item.property_id || item.id || ''),
        address,
        price: typeof item.list_price === 'number' ? item.list_price : 0,
        propertyType: 'other',
        status: 'for-sale',
        beds: typeof desc.beds === 'number' ? desc.beds : 0,
        baths: typeof desc.baths === 'number' ? desc.baths : 0,
        sqft: typeof desc.sqft === 'number' ? desc.sqft : 0,
        images,
        url,
        scrapedAt: new Date().toISOString(),
    };
}

function parseFromHtml($: cheerio.CheerioAPI, url: string): PropertyDetail {
    const priceText = $('[data-testid="price"], [class*="price"]').first().text();
    const price = parseInt(priceText.replace(/[^0-9]/g, ''), 10) || 0;

    const addressText = $('[data-testid="address"], [class*="address"]').first().text().trim();
    const parts = addressText.split(',').map((s) => s.trim());
    const stateZip = parts[2] || '';
    const stateMatch = stateZip.match(/([A-Z]{2})\s*(\d{5})/);

    const statsText = $('body').text();
    const beds = parseInt(statsText.match(/(\d+)\s*(?:bed|br|bd)/i)?.[1] || '0', 10);
    const baths = parseInt(statsText.match(/(\d+\.?\d*)\s*(?:bath|ba)/i)?.[1] || '0', 10);
    const sqft = parseInt(statsText.replace(/,/g, '').match(/(\d+)\s*(?:sqft|sq\.?\s*ft)/i)?.[1] || '0', 10);

    const images: string[] = [];
    $('img[src*="ssl.cdn-redfin"]').each((_, el) => {
        const src = $(el).attr('src');
        if (src) images.push(src);
    });

    return {
        featureType: 'property_details',
        propertyId: '',
        address: {
            street: parts[0] || '',
            city: parts[1] || '',
            state: stateMatch?.[1] || '',
            zipCode: stateMatch?.[2] || '',
        },
        price,
        propertyType: 'other',
        status: 'for-sale',
        beds,
        baths,
        sqft,
        images,
        url,
        scrapedAt: new Date().toISOString(),
    };
}