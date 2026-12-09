export type DepopPageType =
    | 'product'
    | 'search'
    | 'seller'
    | 'brand'
    | 'category'
    | 'unknown';

export interface ParsedDepopUrl {
    pageType: DepopPageType;
    productSlug?: string;
    productId?: string;
    username?: string;
    brandSlug?: string;
    categoryPath?: string;
    searchQuery?: string;
    raw: string;
}

export function parseDepopUrl(input: string): ParsedDepopUrl {
    const raw = input.trim();
    let url: URL;
    try {
        url = new URL(raw.startsWith('http') ? raw : `https://www.depop.com/${raw.replace(/^\//, '')}`);
    } catch {
        return { pageType: 'unknown', raw };
    }

    const parts = url.pathname.split('/').filter(Boolean);
    // Strip locale prefixes like /us/ /uk/ /au/
    if (parts[0] && /^(us|uk|au|eu|de|fr|it|ca)$/i.test(parts[0])) {
        parts.shift();
    }

    if (parts[0] === 'products' && parts[1]) {
        const slug = parts[1];
        if (/^\d+$/.test(slug)) {
            return { pageType: 'product', productId: slug, productSlug: slug, raw };
        }
        return { pageType: 'product', productSlug: slug, raw };
    }

    if (parts[0] === 'search') {
        return {
            pageType: 'search',
            searchQuery: url.searchParams.get('q') ?? url.searchParams.get('what') ?? '',
            raw,
        };
    }

    if (parts[0] === 'brands' && parts[1]) {
        return { pageType: 'brand', brandSlug: parts[1], raw };
    }

    if (parts[0] === 'category' && parts.length >= 2) {
        return { pageType: 'category', categoryPath: parts.slice(1).join('/'), raw };
    }

    // Shop: /{username}/
    if (parts.length === 1 && parts[0] && !['login', 'signup', 'cart', 'sell', 'explore'].includes(parts[0])) {
        return { pageType: 'seller', username: parts[0], raw };
    }

    return { pageType: 'unknown', raw };
}
