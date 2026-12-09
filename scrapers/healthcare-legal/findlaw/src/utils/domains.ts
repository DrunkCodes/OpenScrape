/**
 * Hosts that are never a business's own website.
 *
 * A directory page carries its operator's links (terms, privacy, sister sites)
 * and platform links (social, analytics, CDNs) alongside the listing it
 * describes. Those must never be mistaken for the business's own website, so
 * any URL on these hosts is rejected before it reaches a record.
 */
const DIRECTORY_OWNED_HOSTS = [
    // Directory and its operators
    'findlaw.com',
    'lawyers.com',
    'internetbrands.com',
    'thomsonreuters.com',
    'abogado.com',
    'lawinfo.com',
    'superlawyers.com',
    'martindale.com',
    'avvo.com',
    // Platform / shared infrastructure
    'reddit.com',
    'google.com',
    'gstatic.com',
    'googleusercontent.com',
    'goo.gl',
    'schema.org',
    'w3.org',
    'cloudflare.com',
    'amazonaws.com',
    'akamai.net',
    'akamaized.net',
    // Social profiles are reported separately, never as the website
    'facebook.com',
    'fb.com',
    'instagram.com',
    'twitter.com',
    'x.com',
    'linkedin.com',
    'youtube.com',
    'youtu.be',
    'tiktok.com',
    'pinterest.com',
];

/** True when the URL points at the directory itself, a platform, or a social profile. */
export function isDirectoryOwned(url: string): boolean {
    let host: string;
    try {
        host = new URL(url.startsWith('http') ? url : `https://${url}`).hostname.toLowerCase();
    } catch {
        return true;
    }
    return DIRECTORY_OWNED_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/**
 * Drop entries that explain what an award is rather than naming one this
 * business received, plus duplicates and oversized blobs.
 */
const AWARD_LEGEND =
    /this award is granted|average peer review score|granted to attorneys|reviews? with .{0,20}stars?|given year on|who-we-are|super lawyers® list/i;

export function cleanAwardList(values: string[] | null | undefined): string[] | null {
    if (!values?.length) return null;
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of values) {
        const text = String(raw).replace(/\s+/g, ' ').trim();
        if (!text || text.length > 160) continue;
        if (AWARD_LEGEND.test(text)) continue;
        const key = text.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(text);
    }
    return out.length ? out : null;
}
