/**
 * Gelbe Seiten URL helpers.
 *
 * Result lists: /Suche/{category}/{city} (city-mode) or /Suche/{keyword}
 * (nationwide keyword mode). The server canonicalizes to /branchen/... and
 * handles umlauts transparently. Detail pages are /gsbiz/{uuid}.
 *
 * Deeper pages are not URL-addressable: the results page loads more entries
 * through a form submission with a startIndex, which the client implements.
 */

export function slugify(s: string): string {
    return String(s || '')
        .trim()
        .toLowerCase()
        .replace(/ä/g, 'ae')
        .replace(/ö/g, 'oe')
        .replace(/ü/g, 'ue')
        .replace(/ß/g, 'ss')
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/**
 * Build the first-page results URL for one search task.
 * - city mode: /Suche/{category}/{city}
 * - keyword mode: /Suche/{keyword} (nationwide)
 */
export function buildSearchUrl(term: string, city: string, mode: 'keyword' | 'city'): string {
    const t = (term || '').trim();
    if (!t) return '';
    const encoded = encodeURIComponent(t);
    if (mode === 'keyword' || !city?.trim()) {
        return `https://www.gelbeseiten.de/Suche/${encoded}`;
    }
    return `https://www.gelbeseiten.de/Suche/${encoded}/${encodeURIComponent(city.trim())}`;
}

/** Make any path or absolute Gelbe Seiten link absolute. */
export function absoluteUrl(raw: string): string {
    const trimmed = (raw || '').trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `https://www.gelbeseiten.de${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
}

/** Extract the /gsbiz/{uuid} id from a detail URL. */
export function extractBusinessId(url: string): string | null {
    const m = String(url || '').match(/gsbiz\/([0-9a-f-]{36})/i);
    return m ? m[1] : null;
}

/** Decode the site's base64-encoded third-party website attribute. */
export function decodeSiteAttribute(value: string | undefined): string | undefined {
    if (!value) return undefined;
    try {
        const dec = Buffer.from(value, 'base64').toString('utf-8');
        return /^https?:\/\//i.test(dec) ? dec : undefined;
    } catch {
        return undefined;
    }
}
