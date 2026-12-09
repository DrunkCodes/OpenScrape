/** Company slug helpers for Lever career boards. */

export function normalizeCompanySlug(raw: string): string {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed) return '';
    try {
        if (trimmed.includes('://') || trimmed.includes('.')) {
            const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
            if (url.hostname.toLowerCase().includes('lever.co')) {
                const parts = url.pathname.split('/').filter(Boolean);
                const postingsIdx = parts.findIndex((p) => p.toLowerCase() === 'postings');
                if (postingsIdx >= 0 && parts[postingsIdx + 1]) {
                    return parts[postingsIdx + 1].toLowerCase().replace(/[^a-z0-9_-]/g, '');
                }
                if (parts.length) return parts[0].toLowerCase().replace(/[^a-z0-9_-]/g, '');
            }
        }
    } catch {
        /* fall through to plain-slug handling */
    }
    return trimmed
        .replace(/^jobs\.lever\.co\//, '')
        .replace(/^jobs\.eu\.lever\.co\//, '')
        .split('/')[0]
        .replace(/[^a-z0-9_-]/g, '');
}

export function uniqueCompanySlugs(slugs: string[]): string[] {
    const unique = [...new Set(slugs.map(normalizeCompanySlug).filter(Boolean))];
    return unique.length ? unique : ['spotify'];
}
