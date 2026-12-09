import { getMarketplace } from '../config/countries.js';
import type { AmazonCountryCode } from '../types.js';

export const MARKETPLACE_USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function marketplaceHeaders(
    country: AmazonCountryCode,
    extra: Record<string, string> = {},
): Record<string, string> {
    const { locale } = getMarketplace(country);
    return {
        'User-Agent': MARKETPLACE_USER_AGENT,
        'Accept':
            'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
        'Accept-Language': `${locale},en;q=0.9`,
        'Upgrade-Insecure-Requests': '1',
        'sec-ch-ua': '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
        'sec-ch-ua-mobile': '?0',
        'sec-ch-ua-platform': '"Windows"',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'same-origin',
        'Sec-Fetch-User': '?1',
        ...extra,
    };
}

export function isBotChallenge(html: string): boolean {
    const lower = html.toLowerCase();
    return (
        lower.includes('api-services-support@amazon.com') ||
        lower.includes('type the characters you see') ||
        lower.includes('robot check') ||
        lower.includes('enter the characters you see below') ||
        lower.includes('automated access') ||
        (lower.includes('captcha') && (lower.includes('amazon') || lower.includes('continue shopping')))
    );
}

/** The marketplace's generic "Sorry! Something went wrong" error page. */
export function isMarketplaceErrorPage(html: string): boolean {
    return /Sorry! Something went wrong/i.test(html) && html.length < 30_000;
}

export function isNotFound(html: string): boolean {
    return (
        /404 - Document Not Found/i.test(html) ||
        (/Page Not Found/i.test(html) && html.includes('Dogs of Amazon')) ||
        /a href=["']\/dogpage["']|dogs of amazon/i.test(html)
    );
}

/** True when a seller profile page exists but the seller has no visible store profile content. */
export function isSellerNotFound(html: string): boolean {
    return (
        isNotFound(html) ||
        /seller .* (does not exist|cannot be found|no longer)/i.test(html) ||
        (/Looking for something\?/i.test(html) && html.includes('seller'))
    );
}

export function hasNextSearchPage(html: string, currentPage: number): boolean {
    const nextLink = html.match(new RegExp(`page=${currentPage + 1}`, 'i'));
    return Boolean(nextLink) || /aria-label=["']Go to next page["']/i.test(html);
}
