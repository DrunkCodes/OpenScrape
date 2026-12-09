export const EBAY_USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function ebayHeaders(locale: string): Record<string, string> {
    return {
        'Accept-Language': `${locale},en;q=0.9`,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'User-Agent': EBAY_USER_AGENT,
        'Upgrade-Insecure-Requests': '1',
    };
}

export function pageHasSearchContent(html: string): boolean {
    return (
        html.includes('s-item') ||
        html.includes('srp-results') ||
        html.includes('data-view="mi:1686|iid:') ||
        html.includes('str-items-grid') ||
        html.includes('s-card__title')
    );
}

export function pageHasSellerProfileContent(html: string): boolean {
    return (
        html.includes('str-seller-card') ||
        html.includes('str-about-stores') ||
        html.includes('ux-seller-section') ||
        html.includes('str-items-grid') ||
        pageHasSearchContent(html)
    );
}

export function pageHasProductContent(html: string): boolean {
    return (
        html.includes('x-item-title') ||
        html.includes('application/ld+json') ||
        html.includes('og:title') ||
        html.includes('product-spectator') ||
        html.includes('x-product-summary') ||
        /\/itm\/\d+/.test(html) ||
        /\/p\/\d+/.test(html)
    );
}

export function pageHasCatalogContent(html: string): boolean {
    return (
        html.includes('product-spectator') ||
        html.includes('x-product-summary') ||
        html.includes('"epid"') ||
        /\/p\/\d+/.test(html)
    );
}

export function isNotFound(html: string, pageTitle: string, url: string): boolean {
    if (url.includes('/sch/')) return false;

    const title = pageTitle.toLowerCase();
    const lower = html.toLowerCase();
    return (
        title.includes('error page') ||
        (lower.includes('looks like this listing') && lower.includes('no longer available')) ||
        (lower.includes('this listing has been') && lower.includes('ended'))
    );
}

export const SEARCH_WAIT_SELECTOR = '.s-item, .srp-results, .str-items-grid, .s-card';
export const DETAILS_WAIT_SELECTOR =
    'h1, meta[property="og:title"], .x-price-primary, script[type="application/ld+json"]';
export const FEEDBACK_WAIT_SELECTOR = '.fdbk-container, #feedback-cards, .card__body, table.fdbk';
export const DEALS_WAIT_SELECTOR = '.deals-card, .ebayui-dne-item-card, [data-testid="item-card"]';
export const SELLER_PROFILE_WAIT_SELECTOR = '.str-seller-card, .str-about-stores, h1, .ux-seller-section';
export const CATALOG_WAIT_SELECTOR =
    'h1, meta[property="og:title"], .x-product-summary, .product-spectator, script[type="application/ld+json"]';
