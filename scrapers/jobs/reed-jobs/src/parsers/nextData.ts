export function extractNextData(html: string): Record<string, unknown> | null {
    const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!match?.[1]) return null;
    try {
        return JSON.parse(match[1]) as Record<string, unknown>;
    } catch {
        return null;
    }
}

export function extractPageProps<T>(html: string): T | null {
    const data = extractNextData(html);
    const props = data?.props as Record<string, unknown> | undefined;
    const pageProps = props?.pageProps as T | undefined;
    return pageProps ?? null;
}