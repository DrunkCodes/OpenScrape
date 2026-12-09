import type { YelpLocaleCode } from '../types.js';
import {
    GATEWAY_LOCALES,
    isGatewayCountryCode,
    type GatewayCountryCode,
    type GatewayLocaleConfig,
} from './gatewayLocales.js';

export interface YelpLocaleConfig {
    code: YelpLocaleCode;
    domain: string;
    baseUrl: string;
    language: string;
    country: string;
}

export type AccessLocaleConfig = YelpLocaleConfig | GatewayLocaleConfig;

export const LOCALES: Record<YelpLocaleCode, YelpLocaleConfig> = {
    US: {
        code: 'US',
        domain: 'www.yelp.com',
        baseUrl: 'https://www.yelp.com',
        language: 'en-US',
        country: 'US',
    },
};

const DEFAULT_LOCALE: YelpLocaleCode = 'US';

export function resolveLocale(code?: string): YelpLocaleConfig {
    const upper = (code ?? DEFAULT_LOCALE).toUpperCase() as YelpLocaleCode;
    return LOCALES[upper] ?? LOCALES[DEFAULT_LOCALE];
}

/** Locale used for HTTP access (gateway country on Apify, data locale otherwise). */
export function resolveAccessLocale(code?: string): AccessLocaleConfig {
    const upper = code?.toUpperCase();
    if (upper && isGatewayCountryCode(upper)) {
        return GATEWAY_LOCALES[upper as GatewayCountryCode];
    }
    return resolveLocale(code);
}

export function isGatewayAccessLocale(code?: string): boolean {
    return isGatewayCountryCode(code);
}

/** Rewrite a Yelp URL to the current gateway domain (e.g. yelp.com → yelp.fr). */
export function rewriteUrlForAccessLocale(url: string, accessLocaleCode: string): string {
    try {
        const parsed = new URL(url);
        if (!/(^|\.)yelp\./i.test(parsed.hostname)) return url;
        const access = resolveAccessLocale(accessLocaleCode);
        const accessHost = new URL(access.baseUrl).hostname;
        parsed.hostname = accessHost;
        return parsed.toString();
    } catch {
        return url;
    }
}

export function buildSearchUrl(keyword: string, location: string, localeCode?: string): string {
    const locale = resolveAccessLocale(localeCode);
    const params = new URLSearchParams();
    if (keyword.trim()) params.set('find_desc', keyword.trim());
    if (location.trim()) params.set('find_loc', location.trim());
    const qs = params.toString();
    return qs ? `${locale.baseUrl}/search?${qs}` : `${locale.baseUrl}/search`;
}

export function buildBizUrl(aliasOrPath: string, localeCode?: string): string {
    const locale = resolveAccessLocale(localeCode);
    const trimmed = aliasOrPath.trim().replace(/^\/+/, '');

    if (/^https?:\/\//i.test(trimmed)) {
        return trimmed;
    }

    if (trimmed.startsWith('biz/')) {
        return `${locale.baseUrl}/${trimmed}`;
    }

    return `${locale.baseUrl}/biz/${trimmed}`;
}

export function buildBizPhotosUrl(
    aliasOrPath: string,
    localeCode?: string,
    options: { tab?: string; start?: number } = {},
): string {
    const locale = resolveAccessLocale(localeCode);
    const trimmed = aliasOrPath.trim().replace(/^\/+/, '');

    let base: string;
    if (/^https?:\/\//i.test(trimmed)) {
        base = trimmed.replace(/\/biz\//i, '/biz_photos/');
    } else if (trimmed.startsWith('biz_photos/')) {
        base = `${locale.baseUrl}/${trimmed}`;
    } else if (trimmed.startsWith('biz/')) {
        base = `${locale.baseUrl}/${trimmed.replace(/^biz\//, 'biz_photos/')}`;
    } else {
        base = `${locale.baseUrl}/biz_photos/${trimmed}`;
    }

    const params = new URLSearchParams();
    if (options.tab && options.tab !== 'all') {
        params.set('tab', options.tab);
    }
    if (options.start && options.start > 0) {
        params.set('start', String(options.start));
    }

    const qs = params.toString();
    return qs ? `${base.split('?')[0]}?${qs}` : base.split('?')[0];
}

export function buildCategoryUrl(categoryPath: string, location: string, localeCode?: string): string {
    const locale = resolveAccessLocale(localeCode);
    const path = categoryPath.trim().replace(/^\/+/, '');
    const base = path.startsWith('c/') ? `${locale.baseUrl}/${path}` : `${locale.baseUrl}/c/${path}`;
    if (!location.trim()) return base;
    const params = new URLSearchParams({ find_loc: location.trim() });
    return `${base}?${params.toString()}`;
}

export function buildEventsUrl(location: string, localeCode?: string): string {
    const locale = resolveAccessLocale(localeCode);
    const params = new URLSearchParams();
    if (location.trim()) params.set('find_loc', location.trim());
    const qs = params.toString();
    return qs ? `${locale.baseUrl}/events?${qs}` : `${locale.baseUrl}/events`;
}

export function isYelpUrl(url: string, localeCode?: string): boolean {
    const locale = resolveLocale(localeCode);
    try {
        const parsed = new URL(url);
        return (
            parsed.hostname === locale.domain ||
            /(^|\.)yelp\.(com|ca|co\.uk|fr|it|pt|de|ie|es|com\.br)$/i.test(parsed.hostname)
        );
    } catch {
        return false;
    }
}
