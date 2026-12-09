import { resolveAccessLocale } from '../config/locales.js';

export const YELP_USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function yelpHeaders(localeCode = 'US'): Record<string, string> {
    const locale = resolveAccessLocale(localeCode);
    return {
        'Accept-Language': `${locale.language},en;q=0.9`,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'User-Agent': YELP_USER_AGENT,
        'Upgrade-Insecure-Requests': '1',
    };
}

export function yelpGraphqlHeaders(
    referer: string,
    operationName: string,
    localeCode = 'US',
): Record<string, string> {
    return {
        ...yelpHeaders(localeCode),
        'Content-Type': 'application/json',
        Origin: 'https://www.yelp.com',
        Referer: referer,
        'x-apollo-operation-name': operationName,
    };
}

export function hasMinimalBizContent(html: string): boolean {
    return (
        html.includes('name="yelp-biz-id"') ||
        html.includes("name='yelp-biz-id'") ||
        (html.includes('application/ld+json') && html.includes('"@type"'))
    );
}

/** True when HTML is from a Yelp business detail page (not homepage/search). */
export function isBizPageHtml(html: string): boolean {
    return (
        html.includes('name="yelp-biz-id"') ||
        html.includes("name='yelp-biz-id'") ||
        html.includes('data-testid="biz-name"') ||
        (html.includes('biz-page-content') && /\/biz\/[a-z0-9-]+/i.test(html))
    );
}

export function pageHasYelpContent(html: string): boolean {
    return (
        html.includes('name="yelp-biz-id"') ||
        html.includes('data-hypernova-key') ||
        html.includes('application/ld+json') ||
        html.includes('data-testid="serp-ia-card"') ||
        html.includes('class="search-result') ||
        html.includes('class="container__') ||
        html.includes('biz-page-content') ||
        html.includes('review-list') ||
        html.includes('searchResultBusiness') ||
        html.includes('react-root-props') ||
        html.includes('__NEXT_DATA__') ||
        /\/biz\/[a-z0-9-]+/i.test(html)
    );
}

/** DataDome fingerprint patterns (script URLs, iframe hosts, cookie names). */
export const DATADOME_SIGNALS = [
    'datadome',
    'dd.js',
    'ddjskey',
    'dd.captcha',
    'captcha-delivery.com',
    'ct.captcha-delivery.com',
    'geo.captcha-delivery.com',
    'dd-captcha',
    'dd-captcha-container',
    'var dd=',
    'datadome.co',
    'ddcookie',
] as const;

export function isDataDomeChallenge(html: string, pageUrl = '', pageTitle = ''): boolean {
    if (pageHasYelpContent(html)) return false;

    const haystack = `${html}\n${pageTitle}\n${pageUrl}`.toLowerCase();
    return DATADOME_SIGNALS.some((signal) => haystack.includes(signal));
}

/** @deprecated Use isDataDomeChallenge — kept for callers that pass pageTitle. */
export function isDataDomeInterstitial(html: string, pageTitle = '', pageUrl = ''): boolean {
    return isDataDomeChallenge(html, pageUrl, pageTitle);
}

export function isBotChallenge(html: string): boolean {
    const lower = html.toLowerCase();
    return (
        isDataDomeChallenge(html) ||
        lower.includes('are you a human') ||
        lower.includes('verify you are human') ||
        lower.includes('please verify you are a human') ||
        lower.includes('pardon our interruption') ||
        lower.includes('attention required') ||
        lower.includes('cf-challenge') ||
        lower.includes('challenge-platform') ||
        lower.includes('perimeterx') ||
        lower.includes('px-captcha') ||
        lower.includes('press & hold') ||
        lower.includes('press and hold') ||
        (lower.includes('captcha') && !pageHasYelpContent(html)) ||
        (html.length < 50_000 && !pageHasYelpContent(html) && lower.includes('yelp'))
    );
}

export function isYelpBlock(html: string, statusCode?: number): boolean {
    if (statusCode === 403 || statusCode === 503) return true;

    const lower = html.toLowerCase();
    return (
        isBotChallenge(html) ||
        lower.includes('you have been blocked') ||
        lower.includes('access to this page has been denied') ||
        lower.includes('unusual activity') ||
        lower.includes('temporarily unavailable') ||
        lower.includes('rate limit') ||
        (lower.includes('yelp') && lower.includes('blocked'))
    );
}

export function isNotFound(html: string, pageTitle = ''): boolean {
    const title = pageTitle.toLowerCase();
    const lower = html.toLowerCase();
    return (
        title.includes('page not found') ||
        title.includes('404') ||
        lower.includes('we couldn\'t find the page') ||
        lower.includes('this page is no longer available') ||
        (lower.includes('404') && lower.includes('yelp'))
    );
}

export const BIZ_WAIT_SELECTOR =
    'meta[name="yelp-biz-id"], h1, script[type="application/ld+json"], [data-testid="biz-name"]';
export const SEARCH_WAIT_SELECTOR =
    '[data-testid="serp-ia-card"], .search-result, .container__09f24__mpR8_, h2';
