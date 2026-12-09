/**
 * Low-friction Yelp gateway countries (Lead-Gen pattern).
 * Access US (and other) listings via regional Yelp domains + matching residential proxy IP.
 */
import { resolveLocale } from './locales.js';

export type GatewayCountryCode = 'FR' | 'IT' | 'PT' | 'DE' | 'IE' | 'BR' | 'ES';

export interface GatewayLocaleConfig {
    code: GatewayCountryCode;
    domain: string;
    baseUrl: string;
    language: string;
    apifyProxyCountry: string;
}

/** Order used by Lead-Gen on Apify — FR first, US yelp.com avoided for entry. */
export const GATEWAY_COUNTRY_ORDER: GatewayCountryCode[] = ['FR', 'IT', 'PT', 'DE', 'IE', 'BR', 'ES'];

export const GATEWAY_LOCALES: Record<GatewayCountryCode, GatewayLocaleConfig> = {
    FR: {
        code: 'FR',
        domain: 'www.yelp.fr',
        baseUrl: 'https://www.yelp.fr',
        language: 'fr-FR',
        apifyProxyCountry: 'FR',
    },
    IT: {
        code: 'IT',
        domain: 'www.yelp.it',
        baseUrl: 'https://www.yelp.it',
        language: 'it-IT',
        apifyProxyCountry: 'IT',
    },
    PT: {
        code: 'PT',
        domain: 'www.yelp.pt',
        baseUrl: 'https://www.yelp.pt',
        language: 'pt-PT',
        apifyProxyCountry: 'PT',
    },
    DE: {
        code: 'DE',
        domain: 'www.yelp.de',
        baseUrl: 'https://www.yelp.de',
        language: 'de-DE',
        apifyProxyCountry: 'DE',
    },
    IE: {
        code: 'IE',
        domain: 'www.yelp.ie',
        baseUrl: 'https://www.yelp.ie',
        language: 'en-IE',
        apifyProxyCountry: 'IE',
    },
    BR: {
        code: 'BR',
        domain: 'www.yelp.com.br',
        baseUrl: 'https://www.yelp.com.br',
        language: 'pt-BR',
        apifyProxyCountry: 'BR',
    },
    ES: {
        code: 'ES',
        domain: 'www.yelp.es',
        baseUrl: 'https://www.yelp.es',
        language: 'es-ES',
        apifyProxyCountry: 'ES',
    },
};

export function isGatewayCountryCode(code?: string | null): code is GatewayCountryCode {
    if (!code) return false;
    return Object.prototype.hasOwnProperty.call(GATEWAY_LOCALES, code.toUpperCase());
}

export function resolveGatewayLocale(code: GatewayCountryCode): GatewayLocaleConfig {
    return GATEWAY_LOCALES[code];
}

export function getInitialGatewayCountry(): GatewayCountryCode {
    return GATEWAY_COUNTRY_ORDER[0]!;
}

export function nextGatewayCountry(current: GatewayCountryCode): GatewayCountryCode | null {
    const index = GATEWAY_COUNTRY_ORDER.indexOf(current);
    if (index < 0 || index >= GATEWAY_COUNTRY_ORDER.length - 1) return null;
    return GATEWAY_COUNTRY_ORDER[index + 1] ?? null;
}

/** "Miami, FL" → "miami" (Lead-Gen Method 1: /miami on gateway domain). */
export function locationToYelpSlug(location: string): string {
    const city = location.split(',')[0]?.trim() || location.trim();
    return city
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9-]/g, '')
        .replace(/^-+|-+$/g, '');
}

export function buildLocationSlugUrl(location: string, accessLocaleCode: string): string {
    const slug = locationToYelpSlug(location);
    if (!slug) return '';

    if (isGatewayCountryCode(accessLocaleCode)) {
        return `${resolveGatewayLocale(accessLocaleCode).baseUrl}/${slug}`;
    }

    return `${resolveLocale(accessLocaleCode).baseUrl}/${slug}`;
}
