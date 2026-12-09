/** ShopGoodwill URL parsing for the Scrape By URL feature. */

export type SgwPageType = 'item' | 'search' | 'seller' | 'category' | 'unknown';

export interface ParsedSgwUrl {
    pageType: SgwPageType;
    itemId?: string;
    searchQuery?: string;
    sellerId?: string;
    categoryId?: string;
    sortOrder?: string;
    priceMin?: number;
    priceMax?: number;
}

/** Parse any ShopGoodwill URL into its page type and identifiers. */
export function parseSgwUrl(rawUrl: string): ParsedSgwUrl {
    const parsed: ParsedSgwUrl = { pageType: 'unknown' };

    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        // Accept bare item IDs pasted into the URL list.
        if (/^\d{4,}$/.test(rawUrl.trim())) {
            parsed.pageType = 'item';
            parsed.itemId = rawUrl.trim();
        }
        return parsed;
    }

    // /item/123456789
    const itemMatch = url.pathname.match(/\/item\/(\d+)/i);
    if (itemMatch) {
        parsed.pageType = 'item';
        parsed.itemId = itemMatch[1];
        return parsed;
    }

    // /search?q=... or /Search?... with optional sort/price params
    if (/\/search/i.test(url.pathname) || url.pathname === '/' || url.pathname === '') {
        parsed.pageType = 'search';
        parsed.searchQuery = url.searchParams.get('q') ?? url.searchParams.get('searchText') ?? undefined;
        const sortParam = url.searchParams.get('sort') ?? url.searchParams.get('sortColumn');
        if (sortParam) parsed.sortOrder = sortParam;
        const low = url.searchParams.get('lowPrice') ?? url.searchParams.get('lp');
        const high = url.searchParams.get('highPrice') ?? url.searchParams.get('hp');
        if (low && !Number.isNaN(Number(low))) parsed.priceMin = Number(low);
        if (high && !Number.isNaN(Number(high))) parsed.priceMax = Number(high);
        return parsed;
    }

    // Seller pages: /seller/123 or ?sellerId=123
    const sellerMatch = url.pathname.match(/\/seller[s]?\/(\d+)/i);
    const sellerParam = url.searchParams.get('sellerId') ?? url.searchParams.get('s');
    if (sellerMatch || (sellerParam && /^\d+$/.test(sellerParam))) {
        parsed.pageType = 'seller';
        parsed.sellerId = sellerMatch?.[1] ?? sellerParam!;
        return parsed;
    }

    // Category pages: /c/123 or /category/123
    const catMatch = url.pathname.match(/\/(?:c|category)(?:\/|=)(\d+)/i);
    const catParam = url.searchParams.get('c') ?? url.searchParams.get('categoryId') ?? url.searchParams.get('catIds');
    if (catMatch || (catParam && /^\d+$/.test(catParam))) {
        parsed.pageType = 'category';
        parsed.categoryId = catMatch?.[1] ?? catParam!;
        return parsed;
    }

    return parsed;
}
