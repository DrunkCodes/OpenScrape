/** Returns true when URL looks like an external business website (not Yelp profile/home). */
export function isExternalWebsiteUrl(url: string | null | undefined): boolean {
    if (!url?.trim()) return false;
    const trimmed = url.trim();
    if (trimmed.startsWith('mailto:') || trimmed.startsWith('tel:')) return false;
    try {
        const parsed = new URL(trimmed);
        const host = parsed.hostname.toLowerCase();
        if (host === 'yelp.com' || host.endsWith('.yelp.com')) {
            return parsed.pathname.includes('biz_redir');
        }
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return trimmed.includes('biz_redir');
    }
}
