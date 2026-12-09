// Lightweight pagination helper (reused across features)
export function paginateUntil<T>(
    fetchPage: (pageIndex: number) => Promise<{ items: T[]; hasMore: boolean }>,
    maxItems: number,
): Promise<T[]> {
    return (async () => {
        const collected: T[] = [];
        let pageIndex = 0;

        while (collected.length < maxItems) {
            const { items, hasMore } = await fetchPage(pageIndex);
            if (!items.length) break;
            collected.push(...items);
            if (!hasMore || collected.length >= maxItems) break;
            pageIndex += 1;
        }

        return collected.slice(0, maxItems);
    })();
}

// Amazon legacy (kept for compatibility during transition)
export const AMAZON_USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

export function amazonHeaders(locale: string): Record<string, string> {
    return {
        'Accept-Language': `${locale},en;q=0.9`,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'User-Agent': AMAZON_USER_AGENT,
        'Upgrade-Insecure-Requests': '1',
    };
}

export function isBotChallenge(html: string): boolean {
    const lower = html.toLowerCase();
    return (
        lower.includes('api-services-support@amazon.com') ||
        lower.includes('type the characters you see') ||
        lower.includes('robot check') ||
        lower.includes('enter the characters you see below') ||
        (lower.includes('captcha') && lower.includes('amazon'))
    );
}

export function isSignInPage(html: string): boolean {
    return /<title>\s*Amazon Sign-In\s*<\/title>/i.test(html);
}

export function isNotFound(html: string): boolean {
    return (
        /404 - Document Not Found/i.test(html) ||
        (/Page Not Found/i.test(html) && html.includes('Dogs of Amazon'))
    );
}

// Re-export Walmart helpers for convenience
export {
    isWalmartBlocked,
    pageHasWalmartContent,
    WALMART_USER_AGENT,
    getWalmartLaunchOptions,
} from './walmart.js';
