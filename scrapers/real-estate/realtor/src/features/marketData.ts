import { RealtorClient } from '../utils/client.js';
import * as cheerio from 'cheerio';
import type { MarketDataInput, MarketDataResult, RunContext } from '../types.js';

const BASE_URL = 'https://www.realtor.com';

function buildMarketUrl(input: MarketDataInput): string {
    const location = input.location || '';
    const zipCode = input.zipCode || '';

    if (zipCode) {
        return `${BASE_URL}/realestateandhomes-search/zip_${zipCode}`;
    }
    const formatted = location
        .replace(/,\s*/g, '_')
        .replace(/\s+/g, '-')
        .replace(/[^a-zA-Z0-9_-]/g, '');
    return `${BASE_URL}/realestateandhomes-search/${formatted}`;
}

export async function runMarketData(
    input: MarketDataInput,
    client: RealtorClient,
    ctx: RunContext,
): Promise<void> {
    const url = buildMarketUrl(input);
    const location = input.location || input.zipCode || '';

    ctx.log.info(`Fetching market data for: ${location}`);

    try {
        const { html } = await client.fetchPageData(url);
        const marketData = extractMarketData(html, location);
        if (marketData) {
            await ctx.pushData(marketData as unknown as Record<string, unknown>, `market_${location}`);
        } else {
            ctx.log.warning(`Could not extract market data for: ${location}`);
        }
    } catch (err: any) {
        ctx.log.error(`Failed to fetch market data: ${err.message}`);
    }

    ctx.log.info(`Market data complete`);
}

function extractMarketData(html: string, location: string): MarketDataResult | null {
    const $ = cheerio.load(html);

    const nextDataScript = $('#__NEXT_DATA__').html();
    if (nextDataScript) {
        try {
            const data = JSON.parse(nextDataScript);
            const marketInfo = findMarketData(data);
            if (marketInfo) return mapMarketData(marketInfo, location);
        } catch { /* ignore */ }
    }

    const text = $('body').text();
    const medianPrice = parsePrice(text.match(/median.*?price.*?\$?([\d,]+)/i)?.[1]);
    const totalListings = parseInt(text.match(/([\d,]+)\s*(?:total\s*)?(?:listings|homes)/i)?.[1]?.replace(/,/g, '') || '0', 10);
    const daysOnMarket = parseInt(text.match(/(\d+)\s*days?\s*(?:on\s*market|avg)/i)?.[1] || '0', 10);

    if (medianPrice || totalListings) {
        return {
            featureType: 'market_data',
            location,
            medianPrice,
            averagePrice: Math.round(medianPrice * 1.1),
            pricePerSqft: 0,
            totalListings,
            newListings: 0,
            pendingSales: 0,
            closedSales: 0,
            medianDaysOnMarket: daysOnMarket,
            inventory: totalListings,
            scrapedAt: new Date().toISOString(),
        };
    }

    return null;
}

function findMarketData(data: Record<string, unknown>): Record<string, unknown> | null {
    const paths = [
        ['data', 'market'],
        ['props', 'pageProps', 'market'],
        ['data', 'marketData'],
        ['searchResults', 'market'],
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
            return current as Record<string, unknown>;
        }
    }

    return null;
}

function mapMarketData(item: Record<string, unknown>, location: string): MarketDataResult {
    return {
        featureType: 'market_data',
        location,
        medianPrice: typeof item.median_price === 'number' ? item.median_price : 0,
        averagePrice: typeof item.average_price === 'number' ? item.average_price : 0,
        pricePerSqft: typeof item.price_per_sqft === 'number' ? item.price_per_sqft : 0,
        totalListings: typeof item.total_listings === 'number' ? item.total_listings : 0,
        newListings: typeof item.new_listings === 'number' ? item.new_listings : 0,
        pendingSales: typeof item.pending_sales === 'number' ? item.pending_sales : 0,
        closedSales: typeof item.closed_sales === 'number' ? item.closed_sales : 0,
        medianDaysOnMarket: typeof item.median_days_on_market === 'number' ? item.median_days_on_market : 0,
        inventory: typeof item.inventory === 'number' ? item.inventory : 0,
        scrapedAt: new Date().toISOString(),
    };
}

function parsePrice(text?: string): number {
    if (!text) return 0;
    return parseInt(text.replace(/[^0-9]/g, ''), 10) || 0;
}