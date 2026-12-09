/**
 * INTERNAL: access-routing configuration.
 *
 * This file holds the access-routing pairings used to obtain reliable,
 * low-friction access to public OpenTable pages. It is intentionally NOT
 * exposed anywhere in the input UI, README, dataset output or logs.
 *
 * Do not surface these values to end users. The user only ever picks a market
 * (city / area) — never a route or region.
 */

export type GatewayCountryCode =
    | 'FR'
    | 'DE'
    | 'IE'
    | 'GB'
    | 'CA'
    | 'ES'
    | 'NL'
    | 'IT'
    | 'BE'
    | 'AU'
    | 'MX';

export interface GatewayLocaleConfig {
    code: GatewayCountryCode;
    domain: string;
    baseUrl: string;
    language: string;
    /** Lowercase country code for `__cr.<country>` proxy routing (local/dev proxy). */
    proxyCountry: string;
    /** ISO country code for Apify Proxy country targeting. */
    apifyProxyCountry: string;
}

/** Verified low-friction entry order. */
export const GATEWAY_COUNTRY_ORDER: GatewayCountryCode[] = [
    'FR',
    'DE',
    'IE',
    'GB',
    'CA',
    'ES',
    'NL',
    'IT',
    'BE',
    'AU',
    'MX',
];

export const GATEWAY_LOCALES: Record<GatewayCountryCode, GatewayLocaleConfig> = {
    FR: {
        code: 'FR',
        domain: 'www.opentable.fr',
        baseUrl: 'https://www.opentable.fr',
        language: 'fr-FR,fr;q=0.9,en;q=0.8',
        proxyCountry: 'fr',
        apifyProxyCountry: 'FR',
    },
    DE: {
        code: 'DE',
        domain: 'www.opentable.de',
        baseUrl: 'https://www.opentable.de',
        language: 'de-DE,de;q=0.9,en;q=0.8',
        proxyCountry: 'de',
        apifyProxyCountry: 'DE',
    },
    IE: {
        code: 'IE',
        domain: 'www.opentable.ie',
        baseUrl: 'https://www.opentable.ie',
        language: 'en-IE,en;q=0.9',
        proxyCountry: 'ie',
        apifyProxyCountry: 'IE',
    },
    GB: {
        code: 'GB',
        domain: 'www.opentable.co.uk',
        baseUrl: 'https://www.opentable.co.uk',
        language: 'en-GB,en;q=0.9',
        proxyCountry: 'gb',
        apifyProxyCountry: 'GB',
    },
    CA: {
        code: 'CA',
        domain: 'www.opentable.ca',
        baseUrl: 'https://www.opentable.ca',
        language: 'en-CA,en;q=0.9',
        proxyCountry: 'ca',
        apifyProxyCountry: 'CA',
    },
    ES: {
        code: 'ES',
        domain: 'www.opentable.es',
        baseUrl: 'https://www.opentable.es',
        language: 'es-ES,es;q=0.9,en;q=0.8',
        proxyCountry: 'es',
        apifyProxyCountry: 'ES',
    },
    NL: {
        code: 'NL',
        domain: 'www.opentable.nl',
        baseUrl: 'https://www.opentable.nl',
        language: 'nl-NL,nl;q=0.9,en;q=0.8',
        proxyCountry: 'nl',
        apifyProxyCountry: 'NL',
    },
    IT: {
        code: 'IT',
        domain: 'www.opentable.it',
        baseUrl: 'https://www.opentable.it',
        language: 'it-IT,it;q=0.9,en;q=0.8',
        proxyCountry: 'it',
        apifyProxyCountry: 'IT',
    },
    BE: {
        code: 'BE',
        domain: 'www.opentable.be',
        baseUrl: 'https://www.opentable.be',
        language: 'fr-BE,fr;q=0.9,nl;q=0.8,en;q=0.7',
        proxyCountry: 'be',
        apifyProxyCountry: 'BE',
    },
    AU: {
        code: 'AU',
        domain: 'www.opentable.com.au',
        baseUrl: 'https://www.opentable.com.au',
        language: 'en-AU,en;q=0.9',
        proxyCountry: 'au',
        apifyProxyCountry: 'AU',
    },
    MX: {
        code: 'MX',
        domain: 'www.opentable.com.mx',
        baseUrl: 'https://www.opentable.com.mx',
        language: 'es-MX,es;q=0.9,en;q=0.8',
        proxyCountry: 'mx',
        apifyProxyCountry: 'MX',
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
