/** Category slug helpers for We Work Remotely feeds. */

export const KNOWN_CATEGORIES = [
    'remote-programming-jobs',
    'remote-full-stack-programming-jobs',
    'remote-front-end-programming-jobs',
    'remote-back-end-programming-jobs',
    'remote-devops-sysadmin-jobs',
    'remote-design-jobs',
    'remote-product-jobs',
    'remote-customer-support-jobs',
    'remote-sales-and-marketing-jobs',
    'remote-management-and-finance-jobs',
    'all-other-remote-jobs',
] as const;

export function normalizeCategorySlug(raw: string): string {
    const slug = raw.trim().toLowerCase().replace(/^https?:\/\/[^/]+\//, '').replace(/^categories\//, '');
    if (!slug) return '';
    // Accept bare names like "programming" → map to full slug when unambiguous.
    if (!slug.includes('-') && !slug.includes('/')) {
        const hit = KNOWN_CATEGORIES.find((c) => c.includes(slug));
        if (hit) return hit;
    }
    return slug.replace(/\.rss$/i, '').replace(/^\/+|\/+$/g, '');
}

export function categoryFeedUrls(slugs: string[]): { slug: string; rssUrl: string; htmlUrl: string }[] {
    const base = 'https://weworkremotely.com';
    const unique = [...new Set(slugs.map(normalizeCategorySlug).filter(Boolean))];
    const list = unique.length ? unique : ['remote-programming-jobs'];
    return list.map((slug) => ({
        slug,
        rssUrl: `${base}/categories/${slug}.rss`,
        htmlUrl: `${base}/categories/${slug}`,
    }));
}
