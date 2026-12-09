import * as cheerio from 'cheerio';

/** Extract all JSON-LD blocks from an HTML document. */
export function extractJsonLd($: cheerio.CheerioAPI): Record<string, unknown>[] {
    const blocks: Record<string, unknown>[] = [];
    $('script[type="application/ld+json"]').each((_, el) => {
        const raw = $(el).contents().text();
        if (!raw) return;
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) blocks.push(...parsed);
            else blocks.push(parsed);
        } catch {
            /* ignore malformed JSON-LD */
        }
    });
    return blocks;
}

/** Flatten JSON-LD blocks, expanding @graph containers. */
export function flattenGraph(blocks: Record<string, unknown>[]): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (const block of blocks) {
        const graph = block['@graph'];
        if (Array.isArray(graph)) out.push(...(graph as Record<string, unknown>[]));
        else out.push(block);
    }
    return out;
}

export function findByType(
    blocks: Record<string, unknown>[],
    ...types: string[]
): Record<string, unknown> | null {
    const flat = flattenGraph(blocks);
    for (const node of flat) {
        const t = node['@type'];
        const typeList = Array.isArray(t) ? t : [t];
        if (typeList.some((x) => types.includes(String(x)))) return node;
    }
    return null;
}
