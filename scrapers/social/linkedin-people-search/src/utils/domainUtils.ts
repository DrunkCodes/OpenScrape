export function domainFromUrl(url: string | null | undefined): string | null {
    if (!url) return null;
    try {
        const u = url.startsWith('http') ? url : `https://${url}`;
        const host = new URL(u).hostname.replace(/^www\./, '');
        return host || null;
    } catch {
        return null;
    }
}

const SECONDARY_SUBDOMAINS = new Set(['news', 'blog', 'careers', 'jobs', 'about', 'press', 'media', 'investor', 'ir']);

export function primaryEmailDomain(domain: string): string {
    const parts = domain.split('.');
    if (parts.length <= 2) return domain;
    if (SECONDARY_SUBDOMAINS.has(parts[0])) return parts.slice(1).join('.');
    return domain;
}

function slug(text: string): string {
    return text
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z]/g, '');
}

/** Likely work email patterns from name + company domain (up to 8). */
export function buildWorkEmailGuesses(
    firstName: string | null,
    lastName: string | null,
    domains: string[],
): string[] {
    const out = new Set<string>();
    for (const domain of domains.slice(0, 2)) {
        for (const email of topEmailCandidates(firstName, lastName, domain)) out.add(email);
        const f = firstName ? slug(firstName) : '';
        const l = lastName ? slug(lastName) : '';
        const fi = f.charAt(0);
        if (f && l) {
            out.add(`${f}${l}@${domain}`);
            out.add(`${f}_${l}@${domain}`);
            out.add(`${l}.${f}@${domain}`);
            out.add(`${fi}.${l}@${domain}`);
        }
        if (l) out.add(`${l}@${domain}`);
    }
    return [...out].slice(0, 8);
}

/** Top 3 most likely corporate email patterns. */
export function topEmailCandidates(firstName: string | null, lastName: string | null, domain: string | null): string[] {
    const f = firstName ? slug(firstName) : '';
    const l = lastName ? slug(lastName) : '';
    if (!domain || (!f && !l)) return [];
    const fi = f.charAt(0);
    const candidates: string[] = [];
    if (f && l) {
        candidates.push(`${f}.${l}@${domain}`, `${fi}${l}@${domain}`, `${f}@${domain}`);
    } else if (f) {
        candidates.push(`${f}@${domain}`);
    } else if (l) {
        candidates.push(`${l}@${domain}`);
    }
    return candidates;
}