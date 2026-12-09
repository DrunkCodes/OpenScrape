import type { DepopCountryCode } from '../types.js';

export interface DepopMarketplace {
    country: DepopCountryCode;
    domain: string;
    currency: string;
    locale: string;
}

const MARKETPLACES: Record<DepopCountryCode, DepopMarketplace> = {
    US: {
        country: 'US',
        domain: 'www.depop.com',
        currency: 'USD',
        locale: 'en-US',
    },
    UK: {
        country: 'UK',
        domain: 'www.depop.com',
        currency: 'GBP',
        locale: 'en-GB',
    },
    AU: {
        country: 'AU',
        domain: 'www.depop.com',
        currency: 'AUD',
        locale: 'en-AU',
    },
};

export function getMarketplace(country: DepopCountryCode = 'US'): DepopMarketplace {
    return MARKETPLACES[country] ?? MARKETPLACES.US;
}

export function buildDepopUrl(path: string, country: DepopCountryCode = 'US'): string {
    const { domain } = getMarketplace(country);
    const normalized = path.startsWith('/') ? path : `/${path}`;
    return `https://${domain}${normalized}`;
}

export function detectCountryFromUrl(url: string): DepopCountryCode | null {
    try {
        const hostname = new URL(url).hostname.toLowerCase();
        if (hostname.includes('depop.com')) {
            // Depop is primarily www.depop.com; region handled via headers or query for now
            return 'US';
        }
    } catch {
        return null;
    }
    return null;
}

export const ALL_COUNTRY_CODES = Object.keys(MARKETPLACES) as DepopCountryCode[];
