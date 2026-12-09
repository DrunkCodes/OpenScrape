import { gotScraping } from 'got-scraping';
import type { MercariCountryCode } from '../types.js';
import { COUNTRIES, type CountryConfig } from '../config/countries.js';
import { safeErrorMessage } from './safeLog.js';

export class MercariApiError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'MercariApiError';
    }
}

export interface MercariClientOptions {
    getProxyUrl?: () => Promise<string | undefined>;
    country?: MercariCountryCode;
    maxRetries?: number;
    /** Only sanitized, user-facing messages may flow through here. */
    log?: (message: string) => void;
}

/* ------------------------------------------------------------------ */
/*  Mercari structured catalog shapes                                  */
/* ------------------------------------------------------------------ */

export interface SearchItem {
    id: string;
    name: string;
    description: string;
    price: number;
    originalPrice: number;
    status: string;
    itemCondition: string;
    itemConditionId: string;
    categoryId: string;
    category: { id: string; name: string; parentId?: string; parentName?: string } | null;
    categoryPath?: { id: string; name: string }[];
    brand: { id: string; name: string } | null;
    brandId: string;
    color: string;
    size: string;
    material: string;
    images: string[];
    image: string;
    thumbnail: string;
    slug: string;
    seller: {
        id: string;
        name: string;
        displayName: string;
        avatar: string;
        avatarUrl: string;
        rating: number;
        numRatings: number;
        numSold: number;
        numListings: number;
        verified: boolean;
        isVerified: boolean;
        lastActive: string;
        joinDate: string;
        createdTime: string;
        responseRate: number;
        responseTime: string;
        itemsSold: number;
        itemsListed: number;
        location: string;
        state: string;
        country: string;
        numFollowers: number;
        numFollowing: number;
        description: string;
        bio: string;
    } | null;
    sellerId: string;
    sellerName: string;
    sellerLocation: string;
    shipping: {
        payer: string;
        payerId: string;
        from: string;
        fromId: string;
        method: string;
        methodId: string;
        domestic: boolean;
        international: boolean;
    } | null;
    shipsFrom: string;
    shipsTo: string[];
    location: string;
    itemLocation: string;
    numLikes: number;
    likes: number;
    numComments: number;
    comments: number;
    numViews: number;
    views: number;
    numOffers: number;
    numberOfOffers: number;
    createdTime: string;
    updatedTime: string;
    soldTime: string;
    tags: string[];
    gender: string;
    department: string;
    acceptsOffers: boolean;
    allowOffers: boolean;
    priceIsNegotiable: boolean;
    lowestOfferAccepted: number;
    isPromoted: boolean;
    promoted: boolean;
    isFeatured: boolean;
    quantity: number;
    quantityAvailable: number;
    isHandmade: boolean;
    isVintage: boolean;
    isAuthentic: boolean;
    relatedItems: string[];
    smartPricingEnabled: boolean;
    conditionDescription: string;
    conditionDescriptionRaw: string;
    subcategory: string;
    subCategory: string;
    itemSpecifics: Record<string, string>;
    parentCategoryId: string;
    parentCategoryName: string;
    [key: string]: unknown;
}

export interface MercariItem {
    id: string;
    name: string;
    description: string;
    price: number;
    originalPrice: number;
    status: string;
    itemCondition: string;
    itemConditionId: string;
    categoryId: string;
    category: { id: string; name: string; parentId?: string; parentName?: string } | null;
    categoryPath?: { id: string; name: string }[];
    brand: { id: string; name: string } | null;
    brandId: string;
    color: string;
    size: string;
    material: string;
    images: string[];
    image: string;
    slug: string;
    seller: {
        id: string;
        name: string;
        displayName: string;
        avatar: string;
        avatarUrl: string;
        rating: number;
        numRatings: number;
        numSold: number;
        numListings: number;
        verified: boolean;
        isVerified: boolean;
        lastActive: string;
        joinDate: string;
        createdTime: string;
        responseRate: number;
        responseTime: string;
        itemsSold: number;
        itemsListed: number;
        location: string;
        state: string;
        country: string;
        numFollowers: number;
        numFollowing: number;
        description: string;
        bio: string;
    } | null;
    sellerId: string;
    sellerName: string;
    sellerLocation: string;
    shipping: {
        payer: string;
        payerId: string;
        from: string;
        fromId: string;
        method: string;
        methodId: string;
        domestic: boolean;
        international: boolean;
    } | null;
    shipsFrom: string;
    shipsTo: string[];
    location: string;
    itemLocation: string;
    numLikes: number;
    likes: number;
    numComments: number;
    comments: number;
    numViews: number;
    views: number;
    numOffers: number;
    numberOfOffers: number;
    createdTime: string;
    updatedTime: string;
    soldTime: string;
    tags: string[];
    gender: string;
    department: string;
    acceptsOffers: boolean;
    allowOffers: boolean;
    priceIsNegotiable: boolean;
    lowestOfferAccepted: number;
    isPromoted: boolean;
    promoted: boolean;
    isFeatured: boolean;
    quantity: number;
    quantityAvailable: number;
    isHandmade: boolean;
    isVintage: boolean;
    isAuthentic: boolean;
    relatedItems: string[];
    smartPricingEnabled: boolean;
    conditionDescription: string;
    conditionDescriptionRaw: string;
    subcategory: string;
    subCategory: string;
    itemSpecifics: Record<string, string>;
    parentCategoryId: string;
    parentCategoryName: string;
    [key: string]: unknown;
}

export interface MercariUser {
    id: string;
    name: string;
    displayName: string;
    avatar: string;
    avatarUrl: string;
    description: string;
    bio: string;
    rating: number;
    numRatings: number;
    ratingsCount: number;
    numListings: number;
    itemsListed: number;
    numSold: number;
    itemsSold: number;
    numFollowers: number;
    numFollowing: number;
    createdTime: string;
    joinDate: string;
    lastActive: string;
    isVerified: boolean;
    verified: boolean;
    location: string;
    state: string;
    country: string;
    responseRate: number;
    responseTime: string;
    [key: string]: unknown;
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

function buildWebHeaders(config: CountryConfig): Record<string, string> {
    return {
        Accept: 'application/json',
        'Accept-Language': config.language,
        'Content-Type': 'application/json',
        'User-Agent': 'okhttp/4.9.3',
        'X-Platform': 'android',
        'X-App-Version': '3.14.0',
        'X-App-Name': 'com.kimipos.mercari',
    };
}

function buildApiHeaders(config: CountryConfig): Record<string, string> {
    return {
        Accept: 'application/json',
        'Accept-Language': config.language,
        'Content-Type': 'application/json',
        'User-Agent': 'okhttp/4.9.3',
        'X-Platform': 'android',
        'X-App-Version': '3.14.0',
        'X-App-Name': 'com.kimipos.mercari',
    };
}

function buildBrowserHeaders(config: CountryConfig): Record<string, string> {
    return {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': config.language,
        'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    };
}

/* ------------------------------------------------------------------ */
/*  Mercari US catalog constants                                       */
/* ------------------------------------------------------------------ */

/** Persisted-query hash for the search operation. */
const US_SEARCH_HASH = '495bc8586fffcbab39f9f93530868659ea5865292302875005efbb4f5586eeb4';

const US_ITEM_QUERY =
    'query ($id: String!) { item(id: $id) { ' +
    'id name description price originalPrice status numLikes categoryId itemType categoryTitle ' +
    'created updated pagerId ' +
    'photos { imageUrl thumbnail } ' +
    'seller { id name created } ' +
    'brand { id name } ' +
    'itemCondition { id name } ' +
    'itemCategory { id name } ' +
    'itemCategoryHierarchy { id level name } ' +
    'itemSize { id name } ' +
    'shippingPayer { id name } ' +
    'shippingClass { id name } ' +
    'shippingMethod { id name } ' +
    'authenticItemStatus { status } ' +
    '} }';

const US_SELLER_QUERY =
    'query ($id: Int!) { user(id: $id) { ' +
    'id name username created isProSeller photo ivCode ' +
    'numSales numSellItems followerCount followingCount ' +
    'emailVerified smsVerified ' +
    'ratings { average count } ' +
    '} }';

/* ------------------------------------------------------------------ */
/*  Client                                                             */
/* ------------------------------------------------------------------ */

export class MercariClient {
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly log?: (message: string) => void;
    private country: MercariCountryCode;
    private config: CountryConfig;

    constructor(options: MercariClientOptions = {}) {
        this.getProxyUrl = options.getProxyUrl;
        this.maxRetries = options.maxRetries ?? 5;
        this.log = options.log;
        this.country = options.country ?? 'US';
        this.config = COUNTRIES[this.country] ?? COUNTRIES.US;
    }

    private usAccessToken: string | null = null;
    private usWorkingProxyUrl: string | null = null;

    setCountry(country: MercariCountryCode): void {
        this.country = country;
        this.config = COUNTRIES[country] ?? COUNTRIES.US;
    }

    /**
     * Ensure a valid guest session token and a working connection for Mercari US.
     * The session is pinned to the connection that minted it.
     */
    private async ensureUsSession(): Promise<{ accessToken: string; proxyUrl?: string }> {
        if (this.usAccessToken) {
            return { accessToken: this.usAccessToken, proxyUrl: this.usWorkingProxyUrl ?? undefined };
        }

        const maxSessionAttempts = 20;
        for (let attempt = 1; attempt <= maxSessionAttempts; attempt++) {
            const proxyUrl = await this.getProxyUrl?.();
            try {
                const res = await gotScraping({
                    url: 'https://www.mercari.com/v1/initialize',
                    headers: {
                        'User-Agent':
                            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                        Accept: 'application/json, text/plain, */*',
                        'Accept-Language': 'en-US,en;q=0.9',
                        Referer: 'https://www.mercari.com/',
                        Origin: 'https://www.mercari.com',
                    },
                    proxyUrl,
                    throwHttpErrors: false,
                    timeout: { request: 10_000 },
                    retry: { limit: 0 },
                    useHeaderGenerator: true,
                });

                if (res.statusCode === 200) {
                    const data = JSON.parse(res.body as string);
                    if (data?.accessToken) {
                        this.usAccessToken = data.accessToken;
                        this.usWorkingProxyUrl = proxyUrl ?? null;
                        this.log?.(`Catalog session ready (attempt ${attempt})`);
                        return { accessToken: this.usAccessToken!, proxyUrl: this.usWorkingProxyUrl ?? undefined };
                    }
                }
            } catch {
                // Try the next connection
            }
            await sleep(300);
        }

        throw new MercariApiError(
            'Could not establish a catalog session after several attempts',
            'https://www.mercari.com/v1/initialize',
        );
    }

    /* ---------------------------------------------------------------- */
    /*  Low-level helpers                                               */
    /* ---------------------------------------------------------------- */

    private async requestJson<T = unknown>(
        url: string,
        options: {
            method?: string;
            body?: unknown;
            headers?: Record<string, string>;
        } = {},
    ): Promise<T> {
        const { method = 'GET', body, headers } = options;

        for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
            const proxyUrl = await this.getProxyUrl?.();
            try {
                const response = await gotScraping({
                    url,
                    method: method as 'GET' | 'POST',
                    proxyUrl,
                    responseType: 'text',
                    timeout: { request: 45_000 },
                    throwHttpErrors: false,
                    headers: headers ?? buildWebHeaders(this.config),
                    body: body ? JSON.stringify(body) : undefined,
                    retry: { limit: 0 },
                    useHeaderGenerator: false,
                });

                const status = response.statusCode ?? 0;
                const responseBody = String(response.body ?? '');

                if (status === 429 || status === 503 || status === 502 || status === 403) {
                    this.log?.(`Busy — rotating session (attempt ${attempt}/${this.maxRetries})…`);
                    await sleep(1500 * attempt + Math.floor(Math.random() * 1200));
                    continue;
                }

                if (status >= 400) {
                    throw new MercariApiError(`Catalog request failed (${status})`, url, status, status >= 500);
                }

                if (!responseBody || responseBody === 'null') {
                    return {} as T;
                }

                try {
                    return JSON.parse(responseBody) as T;
                } catch {
                    throw new MercariApiError('Unexpected catalog response', url, status, true);
                }
            } catch (error) {
                if (error instanceof MercariApiError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) throw error;
                this.log?.(safeErrorMessage(error));
                await sleep(700 * attempt);
            }
        }

        throw new MercariApiError('Catalog request failed after retries', url, undefined, true);
    }

    private async requestHtml(url: string): Promise<string> {
        for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
            const proxyUrl = await this.getProxyUrl?.();
            try {
                const response = await gotScraping({
                    url,
                    method: 'GET',
                    proxyUrl,
                    responseType: 'text',
                    timeout: { request: 45_000 },
                    throwHttpErrors: false,
                    headers: {
                        ...buildBrowserHeaders(this.config),
                        'Cache-Control': 'no-cache',
                        'Sec-Fetch-Dest': 'document',
                        'Sec-Fetch-Mode': 'navigate',
                        'Sec-Fetch-Site': 'none',
                        'Upgrade-Insecure-Requests': '1',
                    },
                    retry: { limit: 0 },
                    useHeaderGenerator: false,
                });

                const status = response.statusCode ?? 0;
                if (status === 429 || status === 503 || status === 502 || status === 403) {
                    this.log?.(`Busy — rotating session (attempt ${attempt}/${this.maxRetries})…`);
                    await sleep(1500 * attempt + Math.floor(Math.random() * 1200));
                    continue;
                }

                if (status >= 400) {
                    throw new MercariApiError(`Catalog page failed (${status})`, url, status, status >= 500);
                }

                const body = String(response.body ?? '');
                if (body.length < 500 || /cf-browser-verification|just a moment|attention required/i.test(body)) {
                    this.log?.('Interrupted — rotating session…');
                    await sleep(1200 * attempt + Math.floor(Math.random() * 800));
                    continue;
                }

                return body;
            } catch (error) {
                if (error instanceof MercariApiError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) throw error;
                this.log?.(safeErrorMessage(error));
                await sleep(1000 * attempt);
            }
        }
        throw new MercariApiError('Catalog page failed after retries', url, undefined, true);
    }

    /* ---------------------------------------------------------------- */
    /*  Structured catalog extraction helpers                           */
    /* ---------------------------------------------------------------- */

    private extractNextData(html: string): Record<string, unknown> | null {
        try {
            const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
            if (match?.[1]) {
                const nextData = JSON.parse(match[1]);
                return nextData?.props?.pageProps ?? null;
            }
        } catch {
            // ignore parse errors
        }
        return null;
    }

    private extractItemsFromRsc(html: string): SearchItem[] {
        const items: SearchItem[] = [];
        const rscRe = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
        let m;
        while ((m = rscRe.exec(html)) !== null) {
            const raw = m[1]
                .replace(/\\"/g, '"')
                .replace(/\\n/g, '\n')
                .replace(/\\\\/g, '\\')
                .replace(/\\t/g, '\t');

            const jsonRe = /\{[^{}]*"(?:id|name|price|images?)"[^{}]*\}/g;
            let jm;
            while ((jm = jsonRe.exec(raw)) !== null) {
                try {
                    const obj = JSON.parse(jm[0]);
                    if (obj.id && (obj.name || obj.price)) {
                        items.push(this.normalizeRscItem(obj));
                    }
                } catch {
                    // not valid JSON, skip
                }
            }
        }
        return items;
    }

    private normalizeRscItem(raw: Record<string, unknown>): SearchItem {
        return {
            id: String(raw.id ?? ''),
            name: String(raw.name ?? raw.title ?? ''),
            description: String(raw.description ?? ''),
            price: Number(raw.price ?? 0),
            originalPrice: Number(raw.originalPrice ?? raw.price ?? 0),
            status: String(raw.status ?? 'STATUS_ON_SALE'),
            itemCondition: String(raw.itemCondition ?? ''),
            itemConditionId: String(raw.itemConditionId ?? ''),
            categoryId: String(raw.categoryId ?? ''),
            category: (raw.category as { id: string; name: string }) ?? null,
            categoryPath: Array.isArray(raw.categoryPath) ? raw.categoryPath as { id: string; name: string }[] : undefined,
            brand: (raw.brand as { id: string; name: string }) ?? null,
            brandId: String(raw.brandId ?? ''),
            color: String(raw.color ?? ''),
            size: String(raw.size ?? ''),
            material: String(raw.material ?? ''),
            images: Array.isArray(raw.images) ? raw.images.map(String) : [],
            image: String(raw.image ?? raw.thumbnail ?? ''),
            thumbnail: String(raw.thumbnail ?? raw.image ?? ''),
            slug: String(raw.slug ?? ''),
            seller: (raw.seller as SearchItem['seller']) ?? null,
            sellerId: String(raw.sellerId ?? ''),
            sellerName: String(raw.sellerName ?? (raw.seller as Record<string, unknown>)?.name ?? ''),
            sellerLocation: String(raw.sellerLocation ?? ''),
            shipping: (raw.shipping as SearchItem['shipping']) ?? null,
            shipsFrom: String(raw.shipsFrom ?? ''),
            shipsTo: Array.isArray(raw.shipsTo) ? raw.shipsTo.map(String) : [],
            location: String(raw.location ?? ''),
            itemLocation: String(raw.itemLocation ?? ''),
            numLikes: Number(raw.numLikes ?? raw.likes ?? 0),
            likes: Number(raw.likes ?? raw.numLikes ?? 0),
            numComments: Number(raw.numComments ?? raw.comments ?? 0),
            comments: Number(raw.comments ?? raw.numComments ?? 0),
            numViews: Number(raw.numViews ?? raw.views ?? 0),
            views: Number(raw.views ?? raw.numViews ?? 0),
            numOffers: Number(raw.numOffers ?? raw.numberOfOffers ?? 0),
            numberOfOffers: Number(raw.numOffers ?? raw.numOffers ?? 0),
            createdTime: String(raw.createdTime ?? ''),
            updatedTime: String(raw.updatedTime ?? ''),
            soldTime: String(raw.soldTime ?? ''),
            tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
            gender: String(raw.gender ?? ''),
            department: String(raw.department ?? ''),
            acceptsOffers: Boolean(raw.acceptsOffers),
            allowOffers: Boolean(raw.allowOffers),
            priceIsNegotiable: Boolean(raw.priceIsNegotiable),
            lowestOfferAccepted: Number(raw.lowestOfferAccepted ?? 0),
            isPromoted: Boolean(raw.isPromoted),
            promoted: Boolean(raw.promoted),
            isFeatured: Boolean(raw.isFeatured),
            quantity: Number(raw.quantity ?? 1),
            quantityAvailable: Number(raw.quantityAvailable ?? raw.quantity ?? 1),
            isHandmade: Boolean(raw.isHandmade),
            isVintage: Boolean(raw.isVintage),
            isAuthentic: Boolean(raw.isAuthentic),
            relatedItems: Array.isArray(raw.relatedItems) ? raw.relatedItems.map(String) : [],
            smartPricingEnabled: Boolean(raw.smartPricingEnabled),
            conditionDescription: String(raw.conditionDescription ?? ''),
            conditionDescriptionRaw: String(raw.conditionDescriptionRaw ?? ''),
            subcategory: String(raw.subcategory ?? raw.subCategory ?? ''),
            subCategory: String(raw.subCategory ?? raw.subcategory ?? ''),
            itemSpecifics: (raw.itemSpecifics as Record<string, string>) ?? {},
            parentCategoryId: String(raw.parentCategoryId ?? ''),
            parentCategoryName: String(raw.parentCategoryName ?? ''),
        };
    }

    private extractItemsFromHtml(html: string): SearchItem[] {
        const pageProps = this.extractNextData(html);
        if (pageProps) {
            const items = (pageProps as Record<string, unknown>).items
                ?? (pageProps as Record<string, unknown>).searchResult
                ?? (pageProps as Record<string, unknown>).searchResultData
                ?? null;

            if (Array.isArray(items) && items.length) return items as SearchItem[];

            const sr = (pageProps as Record<string, unknown>).searchResult;
            if (sr && typeof sr === 'object') {
                const nestedItems = (sr as Record<string, unknown>).items;
                if (Array.isArray(nestedItems) && nestedItems.length) return nestedItems as SearchItem[];
            }

            const data = (pageProps as Record<string, unknown>).data;
            if (data && typeof data === 'object') {
                const dataItems = (data as Record<string, unknown>).items;
                if (Array.isArray(dataItems) && dataItems.length) return dataItems as SearchItem[];
            }
        }

        try {
            const rscItems = this.extractItemsFromRsc(html);
            if (rscItems.length) return rscItems;
        } catch {
            // ignore
        }

        try {
            const match2 = html.match(/window\.__INITIAL_STATE__\s*=\s*({[\s\S]*?});\s*<\/script>/);
            if (match2?.[1]) {
                const state = JSON.parse(match2[1]);
                return state?.search?.items ?? state?.items ?? [];
            }
        } catch {
            // ignore
        }

        return [];
    }

    /** Map a raw structured catalog item to the internal SearchItem shape. */
    private mapUsSearchItem(raw: Record<string, unknown>): SearchItem {
        const photos = Array.isArray(raw.photos) ? raw.photos : [];
        const firstPhoto = (photos[0] as Record<string, unknown>) ?? {};
        const imageUrl = (firstPhoto.imageUrl as string) ?? '';
        const thumbnail = (firstPhoto.thumbnail as string) ?? imageUrl;

        const sellerObj = (raw.seller as Record<string, unknown>) ?? {};
        const sellerId = String(sellerObj.sellerId ?? sellerObj.id ?? '');

        const categoryObj = (raw.itemCategory as Record<string, unknown>) ?? {};
        const categoryHierarchy = Array.isArray(raw.itemCategoryHierarchy) ? raw.itemCategoryHierarchy : [];
        const categoryPath = categoryHierarchy.map((c: Record<string, unknown>) => ({
            id: String(c.id ?? ''),
            name: String(c.name ?? ''),
        }));

        const brandObj = (raw.brand as Record<string, unknown>) ?? {};
        const conditionObj = (raw.itemCondition as Record<string, unknown>) ?? {};
        const sizeObj = (raw.itemSize as Record<string, unknown>) ?? {};

        const rawPrice = Number(raw.price ?? 0);
        const rawOriginalPrice = Number(raw.originalPrice ?? rawPrice);

        return {
            id: String(raw.id ?? ''),
            name: String(raw.name ?? ''),
            description: String(raw.description ?? ''),
            price: rawPrice / 100,
            originalPrice: rawOriginalPrice / 100,
            status: String(raw.status ?? 'on_sale'),
            itemCondition: String(conditionObj.name ?? ''),
            itemConditionId: String(conditionObj.id ?? ''),
            categoryId: String(categoryObj.id ?? raw.categoryId ?? ''),
            category: categoryObj.name ? { id: String(categoryObj.id ?? ''), name: String(categoryObj.name) } : null,
            categoryPath: categoryPath.length ? categoryPath : undefined,
            brand: brandObj.name ? { id: String(brandObj.id ?? ''), name: String(brandObj.name) } : null,
            brandId: String(brandObj.id ?? ''),
            color: String(raw.color ?? ''),
            size: String(sizeObj.name ?? ''),
            material: '',
            images: photos.map((p: Record<string, unknown>) => String(p.imageUrl ?? '')).filter(Boolean),
            image: imageUrl,
            thumbnail,
            slug: '',
            seller: sellerId
                ? {
                      id: sellerId,
                      name: String(sellerObj.name ?? sellerId),
                      displayName: String(sellerObj.name ?? sellerId),
                      avatar: '',
                      avatarUrl: '',
                      rating: 0,
                      numRatings: 0,
                      numSold: 0,
                      numListings: 0,
                      verified: false,
                      isVerified: false,
                      lastActive: '',
                      joinDate: '',
                      createdTime: '',
                      responseRate: 0,
                      responseTime: '',
                      itemsSold: 0,
                      itemsListed: 0,
                      location: '',
                      state: '',
                      country: 'US',
                      numFollowers: 0,
                      numFollowing: 0,
                      description: '',
                      bio: '',
                  }
                : null,
            sellerId,
            sellerName: String(sellerObj.name ?? sellerId),
            sellerLocation: '',
            shipping: null,
            shipsFrom: '',
            shipsTo: [],
            location: '',
            itemLocation: '',
            numLikes: 0,
            likes: 0,
            numComments: 0,
            comments: 0,
            numViews: 0,
            views: 0,
            numOffers: 0,
            numberOfOffers: 0,
            createdTime: '',
            updatedTime: '',
            soldTime: '',
            tags: [],
            gender: '',
            department: '',
            acceptsOffers: false,
            allowOffers: false,
            priceIsNegotiable: false,
            lowestOfferAccepted: 0,
            isPromoted: Boolean(raw.promoteType),
            promoted: Boolean(raw.promoteType),
            isFeatured: false,
            quantity: 1,
            quantityAvailable: 1,
            isHandmade: false,
            isVintage: false,
            isAuthentic: Boolean(raw.authenticItemStatus),
            relatedItems: [],
            smartPricingEnabled: false,
            conditionDescription: '',
            conditionDescriptionRaw: '',
            subcategory: '',
            subCategory: '',
            itemSpecifics: {},
            parentCategoryId: '',
            parentCategoryName: '',
        };
    }

    /**
     * Search items on Mercari US via the structured catalog channel.
     * Requires a guest session pinned to the same connection.
     */
    private async searchItemsUs(params: {
        keyword?: string;
        excludeKeyword?: string;
        categoryId?: string[];
        status?: string[];
        itemConditionId?: string[];
        shippingPayerId?: string[];
        priceMin?: number;
        priceMax?: number;
        sort?: string;
        order?: string;
        pageSize?: number;
        pageToken?: string;
    }, isRetry = false): Promise<{ items: SearchItem[]; hasNext: boolean; nextPageToken: string }> {
        const { accessToken, proxyUrl } = await this.ensureUsSession();

        const offset = params.pageToken ? Number.parseInt(params.pageToken, 10) || 0 : 0;
        const length = params.pageSize ?? 30;

        const itemStatuses: number[] = [];
        if (params.status?.length) {
            for (const s of params.status) {
                if (s === 'STATUS_ON_SALE' && !itemStatuses.includes(1)) itemStatuses.push(1);
                if (s === 'STATUS_SOLD_OUT' && !itemStatuses.includes(2)) itemStatuses.push(2);
            }
        }

        const itemConditions: number[] = (params.itemConditionId ?? [])
            .map((c) => Number.parseInt(c, 10))
            .filter((n) => Number.isFinite(n) && n > 0);

        const shippingPayerIds: number[] = (params.shippingPayerId ?? [])
            .map((p) => Number.parseInt(p, 10))
            .filter((n) => Number.isFinite(n) && n > 0);

        const categoryIds: number[] | null = params.categoryId?.length
            ? params.categoryId.map((c) => Number.parseInt(c, 10)).filter((n) => Number.isFinite(n) && n > 0)
            : null;

        let sortBy = 0;
        if (params.sort === 'SORT_PRICE') sortBy = params.order === 'ORDER_ASC' ? 3 : 4;
        else if (params.sort === 'SORT_LIKE') sortBy = 2;

        const criteria: Record<string, unknown> = {
            offset,
            soldItemsOffset: 0,
            promotedItemsOffset: offset,
            sortBy,
            length,
            query: params.keyword || '',
            categoryIds: categoryIds?.length ? categoryIds : null,
            brandIds: null,
            itemConditions,
            shippingPayerIds,
            sizeGroupIds: [],
            sizeIds: [],
            itemStatuses,
            customFacets: [],
            facetTypes: [
                'category_ids_hierarchical',
                'brand_ids',
                'condition_ids',
                'item_status',
                'shipping_payer_ids',
                'price',
            ],
            authenticities: [],
            deliveryType: 'all',
            state: null,
            locale: null,
            shopPageUri: null,
            nationalShippingFeeMin: null,
            nationalShippingFeeMax: null,
            withCouponOnly: null,
            excludeShippingTypes: [],
            savedSearchId: null,
            countrySources: [],
            withDealsOnly: false,
            showDescription: true,
        };

        if (params.priceMin != null && params.priceMin > 0) {
            criteria.minPrice = Math.round(params.priceMin * 100);
        }
        if (params.priceMax != null && params.priceMax > 0) {
            criteria.maxPrice = Math.round(params.priceMax * 100);
        }

        const HASH = US_SEARCH_HASH;
        const query = new URLSearchParams({
            operationName: 'searchFacetQuery',
            variables: JSON.stringify({ criteria }),
            extensions: JSON.stringify({ persistedQuery: { version: 1, sha256Hash: HASH } }),
        });
        const url = `https://www.mercari.com/v1/api?${query.toString()}`;

        try {
            const res = await gotScraping({
                url,
                headers: {
                    'User-Agent':
                        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                    Accept: '*/*',
                    'Accept-Language': 'en-US,en;q=0.9',
                    Referer: `https://www.mercari.com/search/?keyword=${encodeURIComponent(params.keyword || '')}`,
                    Origin: 'https://www.mercari.com',
                    'x-apollo-operation-name': 'searchFacetQuery',
                    authorization: `Bearer ${accessToken}`,
                },
                proxyUrl,
                throwHttpErrors: false,
                timeout: { request: 30_000 },
                retry: { limit: 0 },
                useHeaderGenerator: true,
            });

            if (res.statusCode === 401 || res.statusCode === 403) {
                this.usAccessToken = null;
                this.usWorkingProxyUrl = null;
                if (isRetry) {
                    throw new MercariApiError(
                        `Mercari US search unavailable after session refresh (${res.statusCode})`,
                        url,
                        res.statusCode,
                    );
                }
                this.log?.('Session refreshed — retrying search…');
                return this.searchItemsUs(params, true);
            }

            if (res.statusCode >= 400) {
                throw new MercariApiError(
                    `Mercari US search failed (${res.statusCode})`,
                    url,
                    res.statusCode,
                    res.statusCode >= 500,
                );
            }

            const data = JSON.parse(String(res.body ?? '{}'));
            const rawList: Record<string, unknown>[] = data?.data?.search?.itemsList ?? [];
            const items = rawList.map((raw) => this.mapUsSearchItem(raw));

            const hasNext = items.length >= length;
            return {
                items,
                hasNext,
                nextPageToken: hasNext ? String(offset + items.length) : '',
            };
        } catch (error) {
            if (error instanceof MercariApiError) throw error;
            this.log?.(safeErrorMessage(error));
            return { items: [], hasNext: false, nextPageToken: '' };
        }
    }

    /* ---------------------------------------------------------------- */
    /*  Public: search                                                  */
    /* ---------------------------------------------------------------- */

    async searchItems(params: {
        keyword?: string;
        excludeKeyword?: string;
        categoryId?: string[];
        status?: string[];
        itemConditionId?: string[];
        shippingPayerId?: string[];
        priceMin?: number;
        priceMax?: number;
        sort?: string;
        order?: string;
        pageSize?: number;
        pageToken?: string;
    }): Promise<{ items: SearchItem[]; hasNext: boolean; nextPageToken: string }> {
        if (this.country === 'US') {
            return this.searchItemsUs(params);
        }

        const searchParams = new URLSearchParams();
        if (params.keyword) searchParams.set('keyword', params.keyword);
        if (params.excludeKeyword) searchParams.set('exclude_keyword', params.excludeKeyword);
        if (params.priceMin) searchParams.set('price_min', String(params.priceMin));
        if (params.priceMax) searchParams.set('price_max', String(params.priceMax));
        if (params.categoryId?.length) searchParams.set('category_id', params.categoryId.join(','));
        if (params.status?.length) {
            for (const s of params.status) {
                if (s === 'STATUS_ON_SALE') searchParams.set('status', 'on_sale');
                else if (s === 'STATUS_SOLD_OUT') searchParams.set('status', 'sold_out');
            }
        }
        if (params.itemConditionId?.length) {
            searchParams.set('item_condition_id', params.itemConditionId.join(','));
        }
        if (params.shippingPayerId?.length) {
            searchParams.set('shipping_payer_id', params.shippingPayerId.join(','));
        }
        if (params.sort) {
            if (params.sort === 'SORT_CREATED_TIME') searchParams.set('sort', 'created_time');
            else if (params.sort === 'SORT_LIKE') searchParams.set('sort', 'num_likes');
            else if (params.sort === 'SORT_PRICE') searchParams.set('sort', 'price');
        }
        if (params.order) {
            if (params.order === 'ORDER_ASC') searchParams.set('order', 'asc');
            else if (params.order === 'ORDER_DESC') searchParams.set('order', 'desc');
        }

        const searchUrl = `${this.config.baseUrl}/search?${searchParams.toString()}`;

        try {
            const html = await this.requestHtml(searchUrl);
            const items = this.extractItemsFromHtml(html);
            return {
                items,
                hasNext: items.length >= (params.pageSize ?? 30),
                nextPageToken: '',
            };
        } catch (error) {
            this.log?.(safeErrorMessage(error));
            return { items: [], hasNext: false, nextPageToken: '' };
        }
    }

    /* ---------------------------------------------------------------- */
    /*  Seller                                                          */
    /* ---------------------------------------------------------------- */

    private mapUsSellerProfile(raw: Record<string, unknown>): MercariUser {
        const ratings = (raw.ratings as Record<string, unknown>) ?? {};
        const id = String(raw.id ?? '');
        const toIso = (v: unknown): string =>
            typeof v === 'number' && v > 0 ? new Date(v * 1000).toISOString() : '';

        return {
            id,
            name: String(raw.username ?? raw.name ?? ''),
            displayName: String(raw.name ?? raw.username ?? ''),
            avatar: String(raw.photo ?? ''),
            avatarUrl: String(raw.photo ?? ''),
            description: '',
            bio: '',
            rating: Number(ratings.average ?? 0),
            numRatings: Number(ratings.count ?? 0),
            ratingsCount: Number(ratings.count ?? 0),
            numListings: Number(raw.numSellItems ?? 0),
            itemsListed: Number(raw.numSellItems ?? 0),
            numSold: Number(raw.numSales ?? 0),
            itemsSold: Number(raw.numSales ?? 0),
            numFollowers: Number(raw.followerCount ?? 0),
            numFollowing: Number(raw.followingCount ?? 0),
            createdTime: toIso(raw.created),
            joinDate: toIso(raw.created),
            lastActive: '',
            isVerified: Boolean(raw.emailVerified ?? false) || Boolean(raw.smsVerified ?? false),
            verified: Boolean(raw.emailVerified ?? false) || Boolean(raw.smsVerified ?? false),
            location: '',
            state: '',
            country: 'US',
            responseRate: 0,
            responseTime: '',
            ivCode: raw.ivCode ?? null,
            isProSeller: Boolean(raw.isProSeller ?? false),
        } as unknown as MercariUser;
    }

    private async getSellerUs(sellerId: string | number): Promise<MercariUser | null> {
        const numeric = typeof sellerId === 'number' ? sellerId : Number.parseInt(String(sellerId), 10);
        if (!Number.isFinite(numeric) || numeric <= 0) return null;

        const { accessToken, proxyUrl } = await this.ensureUsSession();
        const params = new URLSearchParams({
            query: US_SELLER_QUERY,
            variables: JSON.stringify({ id: numeric }),
        });
        const url = `https://www.mercari.com/v1/api?${params.toString()}`;

        const res = await gotScraping({
            url,
            headers: {
                'User-Agent':
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                Accept: '*/*',
                'Accept-Language': 'en-US,en;q=0.9',
                Referer: `https://www.mercari.com/us/profile/${numeric}/`,
                Origin: 'https://www.mercari.com',
                'apollo-require-preflight': 'true',
                authorization: `Bearer ${accessToken}`,
            },
            proxyUrl,
            throwHttpErrors: false,
            timeout: { request: 30_000 },
            retry: { limit: 0 },
            useHeaderGenerator: true,
        });

        if (res.statusCode >= 400) {
            this.log?.('Seller lookup unavailable right now');
            return null;
        }

        const data = JSON.parse(String(res.body ?? '{}'));
        const raw = data?.data?.user as Record<string, unknown> | undefined;
        if (!raw) return null;
        return this.mapUsSellerProfile(raw);
    }

    /** Merge a seller profile into an already-mapped item (rating, counts, avatar, handle). */
    private async attachSellerProfile(item: MercariItem): Promise<MercariItem> {
        const sellerId = item.sellerId || (item.seller?.id ?? '');
        if (!sellerId) return item;

        try {
            const profile = await this.getSellerUs(sellerId);
            if (!profile) return item;

            const baseName = item.seller?.name ?? '';
            return {
                ...item,
                seller: {
                    ...(item.seller ?? {}),
                    id: profile.id,
                    name: profile.name || baseName,
                    displayName: profile.displayName || baseName,
                    avatar: profile.avatar,
                    avatarUrl: profile.avatarUrl,
                    rating: profile.rating,
                    numRatings: profile.numRatings,
                    numSold: profile.numSold,
                    numListings: profile.numListings,
                    itemsSold: profile.itemsSold,
                    itemsListed: profile.itemsListed,
                    verified: profile.verified,
                    isVerified: profile.isVerified,
                    createdTime: profile.createdTime,
                    joinDate: profile.joinDate,
                    numFollowers: profile.numFollowers,
                    numFollowing: profile.numFollowing,
                    location: profile.location,
                    state: profile.state,
                    country: profile.country,
                    responseRate: profile.responseRate,
                    responseTime: profile.responseTime,
                } as unknown as MercariItem['seller'],
                sellerId: profile.id,
                sellerName: profile.name || baseName,
            };
        } catch (error) {
            this.log?.(safeErrorMessage(error));
            return item;
        }
    }

    /* ---------------------------------------------------------------- */
    /*  Item detail                                                     */
    /* ---------------------------------------------------------------- */

    private async getItemUs(itemId: string, isRetry = false): Promise<MercariItem | null> {
        const { accessToken, proxyUrl } = await this.ensureUsSession();

        const params = new URLSearchParams({
            query: US_ITEM_QUERY,
            variables: JSON.stringify({ id: itemId }),
        });
        const url = `https://www.mercari.com/v1/api?${params.toString()}`;

        const res = await gotScraping({
            url,
            headers: {
                'User-Agent':
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                Accept: '*/*',
                'Accept-Language': 'en-US,en;q=0.9',
                Referer: `https://www.mercari.com/us/item/${itemId}/`,
                Origin: 'https://www.mercari.com',
                'apollo-require-preflight': 'true',
                authorization: `Bearer ${accessToken}`,
            },
            proxyUrl,
            throwHttpErrors: false,
            timeout: { request: 30_000 },
            retry: { limit: 0 },
            useHeaderGenerator: true,
        });

        if (res.statusCode === 401 || res.statusCode === 403) {
            this.usAccessToken = null;
            this.usWorkingProxyUrl = null;
            if (isRetry) {
                throw new MercariApiError(
                    `Mercari US item unavailable after session refresh (${res.statusCode})`,
                    url,
                    res.statusCode,
                );
            }
            this.log?.('Session refreshed — retrying item details…');
            return this.getItemUs(itemId, true);
        }

        if (res.statusCode >= 400) {
            throw new MercariApiError(
                `Mercari US item fetch failed (${res.statusCode})`,
                url,
                res.statusCode,
                res.statusCode >= 500,
            );
        }

        const data = JSON.parse(String(res.body ?? '{}'));
        if (data?.errors?.length) {
            throw new MercariApiError(
                'Mercari US item lookup error',
                url,
                res.statusCode,
            );
        }

        const raw = data?.data?.item as Record<string, unknown> | undefined;
        if (!raw) return null;
        return this.attachSellerProfile(this.mapUsItemDetail(raw));
    }

    /**
     * Get full item details by ID: structured catalog first, then page-level
     * extraction as fallback.
     */
    async getItem(itemId: string): Promise<MercariItem | null> {
        if (this.country === 'US') {
            try {
                const detail = await this.getItemUs(itemId);
                if (detail) return detail;
            } catch {
                this.log?.('Full details unavailable — trying other sources');
            }
        }

        try {
            const url = `${this.config.apiUrl}/v2/items/${itemId}`;
            const data = await this.requestJson<{ data: MercariItem }>(url, {
                headers: buildApiHeaders(this.config),
            });
            if (data?.data) return data.data;
        } catch {
            // Fall through to page extraction
        }

        return this.getItemFromWeb(itemId);
    }

    private mapUsItemDetail(raw: Record<string, unknown>): MercariItem {
        const photos = Array.isArray(raw.photos) ? raw.photos : [];
        const images = photos
            .map((p) => String((p as Record<string, unknown>).imageUrl ?? ''))
            .filter(Boolean);

        const hierarchy = Array.isArray(raw.itemCategoryHierarchy) ? raw.itemCategoryHierarchy : [];
        const categoryPath = hierarchy.map((c) => {
            const cat = c as Record<string, unknown>;
            return { id: String(cat.id ?? ''), name: String(cat.name ?? '') };
        });

        const categoryObj = (raw.itemCategory as Record<string, unknown>) ?? null;
        const brandObj = (raw.brand as Record<string, unknown>) ?? null;
        const condObj = (raw.itemCondition as Record<string, unknown>) ?? null;
        const sizeObj = (raw.itemSize as Record<string, unknown>) ?? null;
        const sellerObj = (raw.seller as Record<string, unknown>) ?? null;
        const payerObj = (raw.shippingPayer as Record<string, unknown>) ?? null;
        const classObj = (raw.shippingClass as Record<string, unknown>) ?? null;
        const methodObj = (raw.shippingMethod as Record<string, unknown>) ?? null;

        const toIso = (v: unknown): string => {
            if (typeof v === 'number' && v > 0) return new Date(v * 1000).toISOString();
            if (typeof v === 'string' && v) return v;
            return '';
        };

        const price = Number(raw.price ?? 0) / 100;
        const originalPrice = Number(raw.originalPrice ?? raw.price ?? 0) / 100;

        return {
            id: String(raw.id ?? ''),
            name: String(raw.name ?? ''),
            description: String(raw.description ?? ''),
            price,
            originalPrice,
            status: String(raw.status ?? ''),
            itemCondition: String(condObj?.name ?? ''),
            itemConditionId: String(condObj?.id ?? ''),
            categoryId: String(raw.categoryId ?? categoryObj?.id ?? ''),
            category: categoryObj?.name
                ? { id: String(categoryObj.id ?? ''), name: String(categoryObj.name) }
                : null,
            categoryPath,
            subcategory: categoryPath.length ? categoryPath[categoryPath.length - 1].name : '',
            subCategory: categoryPath.length ? categoryPath[categoryPath.length - 1].name : '',
            brand: brandObj?.name ? { id: String(brandObj.id ?? ''), name: String(brandObj.name) } : null,
            brandId: String(brandObj?.id ?? ''),
            color: '',
            size: String(sizeObj?.name ?? ''),
            material: '',
            images,
            image: images[0] ?? '',
            thumbnail: images[0] ?? '',
            slug: '',
            seller: sellerObj
                ? ({
                      id: String(sellerObj.id ?? ''),
                      name: String(sellerObj.name ?? ''),
                      displayName: String(sellerObj.name ?? ''),
                      createdTime: toIso(sellerObj.created),
                  } as unknown as MercariItem['seller'])
                : null,
            sellerId: String(sellerObj?.id ?? ''),
            sellerName: String(sellerObj?.name ?? ''),
            sellerLocation: '',
            shipping: {
                payer: String(payerObj?.name ?? ''),
                payerId: String(payerObj?.id ?? ''),
                from: '',
                fromId: '',
                method: String(methodObj?.name ?? ''),
                methodId: String(methodObj?.id ?? ''),
                domestic: true,
                international: false,
            },
            shipsFrom: '',
            shipsTo: [],
            location: '',
            itemLocation: '',
            numLikes: Number(raw.numLikes ?? 0),
            likes: Number(raw.numLikes ?? 0),
            numComments: 0,
            comments: 0,
            numViews: 0,
            views: 0,
            numOffers: 0,
            numberOfOffers: 0,
            createdTime: toIso(raw.created),
            updatedTime: toIso(raw.updated),
            soldTime: '',
            tags: [],
            gender: '',
            department: '',
            acceptsOffers: false,
            allowOffers: false,
            priceIsNegotiable: false,
            lowestOfferAccepted: 0,
            isPromoted: false,
            promoted: false,
            isFeatured: false,
            quantity: 1,
            quantityAvailable: 1,
            isHandmade: false,
            isVintage: false,
            isAuthentic: Boolean(raw.authenticItemStatus),
            relatedItems: [],
            smartPricingEnabled: false,
            conditionDescription: '',
            conditionDescriptionRaw: '',
            itemSpecifics: {},
            parentCategoryId: '',
            parentCategoryName: '',
            itemType: raw.itemType ?? null,
            categoryTitle: raw.categoryTitle ?? null,
            pagerId: raw.pagerId ?? null,
            shippingClass: classObj?.name ?? null,
        } as unknown as MercariItem;
    }

    private async getItemFromWeb(itemId: string): Promise<MercariItem | null> {
        const itemUrl = `${this.config.baseUrl}/item/${itemId}`;
        try {
            const html = await this.requestHtml(itemUrl);

            const pageProps = this.extractNextData(html);
            if (pageProps) {
                const item = (pageProps as Record<string, unknown>).item
                    ?? (pageProps as Record<string, unknown>).itemData
                    ?? (pageProps as Record<string, unknown>).product
                    ?? null;

                if (item && typeof item === 'object') {
                    return item as MercariItem;
                }
            }

            const rscItem = this.extractItemFromRsc(html);
            if (rscItem) return rscItem;
        } catch (error) {
            this.log?.(safeErrorMessage(error));
        }
        return null;
    }

    private extractItemFromRsc(html: string): MercariItem | null {
        const rscRe = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
        let m;
        while ((m = rscRe.exec(html)) !== null) {
            const raw = m[1]
                .replace(/\\"/g, '"')
                .replace(/\\n/g, '\n')
                .replace(/\\\\/g, '\\');

            const jsonRe = /\{[^{}]*"(?:id|name|price|seller|shipping)"[^{}]*\}/g;
            let jm;
            while ((jm = jsonRe.exec(raw)) !== null) {
                try {
                    const obj = JSON.parse(jm[0]);
                    if (obj.id && obj.name && (obj.price || obj.seller)) {
                        return this.normalizeRscItem(obj) as unknown as MercariItem;
                    }
                } catch {
                    // not valid JSON, skip
                }
            }
        }
        return null;
    }

    /* ---------------------------------------------------------------- */
    /*  User / Seller public helpers                                    */
    /* ---------------------------------------------------------------- */

    async getUser(userId: string): Promise<MercariUser | null> {
        if (this.country === 'US') {
            try {
                const profile = await this.getSellerUs(userId);
                if (profile) return profile;
            } catch {
                // fall through to other sources
            }
        }

        try {
            const url = `${this.config.apiUrl}/v2/users/${userId}`;
            const data = await this.requestJson<{ data: MercariUser }>(url, {
                headers: buildApiHeaders(this.config),
            });
            if (data?.data) return data.data;
        } catch {
            // Fall through to page extraction
        }

        return this.getUserFromWeb(userId);
    }

    private async getUserFromWeb(userId: string): Promise<MercariUser | null> {
        const userUrl = `${this.config.baseUrl}/user/profile/${userId}`;
        try {
            const html = await this.requestHtml(userUrl);

            const pageProps = this.extractNextData(html);
            if (pageProps) {
                const user = (pageProps as Record<string, unknown>).user
                    ?? (pageProps as Record<string, unknown>).profile
                    ?? (pageProps as Record<string, unknown>).seller
                    ?? null;

                if (user && typeof user === 'object') {
                    return user as MercariUser;
                }
            }
        } catch {
            // ignore
        }
        return null;
    }

    async getUserItems(
        userId: string,
        options: { pageSize?: number; pageToken?: string; status?: string } = {},
    ): Promise<{ items: SearchItem[]; hasNext: boolean; nextPageToken: string }> {
        try {
            const url = `${this.config.apiUrl}/v2/users/${userId}/items`;
            const data = await this.requestJson<{
                data: { items: SearchItem[]; pageInfo: { endCursor: string; hasNextPage: boolean } };
            }>(url, {
                method: 'POST',
                body: {
                    pageSize: options.pageSize ?? 30,
                    pageToken: options.pageToken ?? '',
                    status: options.status ?? 'STATUS_ON_SALE',
                },
                headers: buildApiHeaders(this.config),
            });

            const items = data?.data?.items ?? [];
            const pageInfo = data?.data?.pageInfo ?? { endCursor: '', hasNextPage: false };
            return {
                items,
                hasNext: pageInfo.hasNextPage ?? false,
                nextPageToken: pageInfo.endCursor ?? '',
            };
        } catch {
            // Fall through to page extraction
        }

        return this.getUserItemsFromWeb(userId, options);
    }

    private async getUserItemsFromWeb(
        userId: string,
        options: { pageSize?: number; pageToken?: string; status?: string } = {},
    ): Promise<{ items: SearchItem[]; hasNext: boolean; nextPageToken: string }> {
        const statusParam = options.status === 'STATUS_SOLD_OUT' ? '/sold' : '';
        const webUrl = `${this.config.baseUrl}/user/profile/${userId}${statusParam}`;
        try {
            const html = await this.requestHtml(webUrl);
            const items = this.extractItemsFromHtml(html);
            return {
                items,
                hasNext: items.length >= (options.pageSize ?? 30),
                nextPageToken: '',
            };
        } catch {
            return { items: [], hasNext: false, nextPageToken: '' };
        }
    }

    /* ---------------------------------------------------------------- */
    /*  Convenience: build URLs                                         */
    /* ---------------------------------------------------------------- */

    buildItemUrl(itemId: string): string {
        return `${this.config.baseUrl}/item/${itemId}`;
    }

    buildUserUrl(userId: string): string {
        return `${this.config.baseUrl}/user/profile/${userId}`;
    }

    buildCategoryUrl(categoryId: string): string {
        return `${this.config.baseUrl}/category/${categoryId}`;
    }

    buildBrandUrl(brandId: string): string {
        return `${this.config.baseUrl}/brand/${brandId}`;
    }
}
