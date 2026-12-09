import type { WayfairCountryCode } from '../types.js';

export interface WayfairMarketplace {
  country: WayfairCountryCode;
  domain: string;
  currency: string;
  locale: string;
}

const MARKETPLACES: Record<WayfairCountryCode, WayfairMarketplace> = {
  US: { country: 'US', domain: 'www.wayfair.com', currency: 'USD', locale: 'en-US' },
  CA: { country: 'CA', domain: 'www.wayfair.ca', currency: 'CAD', locale: 'en-CA' },
  GB: { country: 'GB', domain: 'www.wayfair.co.uk', currency: 'GBP', locale: 'en-GB' },
  DE: { country: 'DE', domain: 'www.wayfair.de', currency: 'EUR', locale: 'de-DE' },
  FR: { country: 'FR', domain: 'www.wayfair.fr', currency: 'EUR', locale: 'fr-FR' },
};

export function getMarketplace(country: WayfairCountryCode = 'US'): WayfairMarketplace {
  return MARKETPLACES[country] ?? MARKETPLACES.US;
}

export function buildWayfairUrl(path: string, country: WayfairCountryCode = 'US'): string {
  const { domain } = getMarketplace(country);
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `https://${domain}${normalized}`;
}

export function productUrl(sku: string, country: WayfairCountryCode = 'US'): string {
  // Wayfair PDP pattern: /category/pdp/slug-{sku}.html or with ?piid=
  return buildWayfairUrl(`/furniture/pdp/placeholder-${sku.toLowerCase()}.html`, country);
}

export const ALL_COUNTRY_CODES = Object.keys(MARKETPLACES) as WayfairCountryCode[];
