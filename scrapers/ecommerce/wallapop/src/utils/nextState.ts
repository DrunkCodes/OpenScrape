/**
 * Extracts the structured page payload embedded in Wallapop web pages.
 * String-aware JSON extraction: braces inside strings are handled safely.
 */

export function extractBuildId(html: string): string | null {
    const m = html.match(/_next\/static\/([A-Za-z0-9_-]+)\/_buildManifest\.js/);
    return m ? m[1] : null;
}

/** Extract the `__NEXT_DATA__` JSON object from an HTML document. */
export function extractNextData(html: string): Record<string, unknown> | null {
    const marker = '<script id="__NEXT_DATA__" type="application/json">';
    let start = html.indexOf(marker);
    let offset = 0;
    if (start < 0) {
        // Attribute order can vary — fall back to a tolerant search.
        const loose = html.indexOf('__NEXT_DATA__');
        if (loose < 0) return null;
        const brace = html.indexOf('{', loose);
        if (brace < 0) return null;
        start = brace;
        offset = brace;
    } else {
        offset = start + marker.length;
    }
    return sliceJson(html, offset);
}

/** Extract `props.pageProps` from a page payload. */
export function extractNextProps(html: string): Record<string, unknown> | null {
    const data = extractNextData(html);
    if (!data) return null;
    const props = data.props as Record<string, unknown> | undefined;
    const pageProps = props?.pageProps;
    return pageProps && typeof pageProps === 'object' ? (pageProps as Record<string, unknown>) : null;
}

/**
 * Find the end of the JSON object that opens at `from` and parse it.
 * Returns null when the slice is not valid JSON.
 */
function sliceJson(body: string, from: number): Record<string, unknown> | null {
    let depth = 0;
    let inStr = false;
    let esc = false;
    let end = -1;
    for (let i = from; i < body.length; i++) {
        const c = body[i];
        if (inStr) {
            if (esc) esc = false;
            else if (c === '\\') esc = true;
            else if (c === '"') inStr = false;
            continue;
        }
        if (c === '"') inStr = true;
        else if (c === '{') depth++;
        else if (c === '}') {
            depth--;
            if (depth === 0) {
                end = i + 1;
                break;
            }
        }
    }
    if (end <= from) return null;
    try {
        return JSON.parse(body.slice(from, end)) as Record<string, unknown>;
    } catch {
        return null;
    }
}
