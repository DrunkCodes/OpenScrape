import { randomBytes } from 'node:crypto';
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { LogMessages } from './actorLog.js';
import { normalizeWebsiteUrl } from './email.js';
import { buildPlacePageUrl, extractPreviewPathFromHtml } from './placePage.js';
import { buildPlacePb, buildSearchPb, type PlacePbInput } from './pb.js';
import type { PlaceRecord, SearchRequest } from '../types.js';
import { isGoogleMapsUrl, parseMapsUrl } from './url.js';

const SEARCH_BASE = 'https://maps.google.com/search';
const PREVIEW_BASE = 'https://www.google.com/maps/preview/place';
const REVIEWS_BASE = 'https://www.google.com/maps/rpc/listugcposts';

export class MapsApiError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'MapsApiError';
    }
}

export interface MapsClientOptions {
    getProxyUrl?: () => Promise<string | undefined>;
    maxRetries?: number;
    log?: (message: string) => void;
}

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

export class MapsClient {
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly log?: (message: string) => void;

    constructor(options: MapsClientOptions) {
        this.getProxyUrl = options.getProxyUrl;
        this.maxRetries = options.maxRetries ?? 3;
        this.log = options.log;
    }

    private async requestText(url: string, referer = 'https://www.google.com/maps/'): Promise<string> {
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const proxyUrl = await this.getProxyUrl?.();
            try {
                const response = await gotScraping({
                    url,
                    method: 'GET',
                    headers: {
                        Accept: '*/*',
                        'Accept-Language': 'en-US,en;q=0.9',
                        Referer: referer,
                    },
                    proxyUrl,
                    responseType: 'text',
                    timeout: { request: 45_000 },
                    throwHttpErrors: false,
                    followRedirect: true,
                    retry: { limit: 0 },
                });

                const status = response.statusCode ?? 0;
                if (status === 429 || status === 503 || status === 999) {
                    this.log?.(LogMessages.requestRetry);
                    await sleep(800 * attempt + Math.floor(Math.random() * 400));
                    continue;
                }

                if (status >= 400) {
                    throw new MapsApiError(`Request failed (HTTP ${status})`, url, status, status >= 500);
                }

                return response.body as string;
            } catch (error) {
                if (error instanceof MapsApiError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) throw error;
                await sleep(800 * attempt);
            }
        }

        throw new MapsApiError('Request failed after retries', url);
    }

    async resolveUrl(url: string): Promise<string> {
        if (!url.includes('maps.app.goo.gl') && !url.includes('goo.gl/maps')) {
            return url;
        }
        const proxyUrl = await this.getProxyUrl?.();
        const response = await gotScraping({
            url,
            method: 'GET',
            proxyUrl,
            followRedirect: false,
            throwHttpErrors: false,
            timeout: { request: 30_000 },
            retry: { limit: 0 },
        });
        const location = response.headers.location;
        if (typeof location === 'string' && location.length > 0) {
            return location.startsWith('http') ? location : `https://www.google.com${location}`;
        }
        return url;
    }

    private buildQueryUrl(base: string, params: Record<string, string>): string {
        const query = Object.entries(params)
            .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
            .join('&');
        return `${base}?${query}`;
    }

    async fetchSearchPage(request: SearchRequest): Promise<string> {
        const query = request.searchLocation
            ? `${request.query} ${request.searchLocation}`.trim()
            : request.query;

        return this.requestText(
            this.buildQueryUrl(SEARCH_BASE, {
                tbm: 'map',
                authuser: '0',
                hl: request.language,
                gl: request.country,
                q: query,
                pb: buildSearchPb(request.latitude, request.longitude, request.zoom, request.offset),
            }),
        );
    }

    async fetchPlacePreview(input: PlacePbInput & { language?: string; country?: string }): Promise<string> {
        return this.requestText(
            this.buildQueryUrl(PREVIEW_BASE, {
                authuser: '0',
                hl: input.language ?? 'en',
                gl: input.country ?? 'us',
                q: input.title,
                pb: buildPlacePb(input),
            }),
        );
    }

    async fetchReviewsPage(
        dataId: string,
        refererUrl: string,
        pageToken = '',
        pageSize = 20,
        sessionId?: string,
    ): Promise<string> {
        const requestId = sessionId ?? randomBytes(12).toString('base64url').slice(0, 21);
        const encodedId = encodeURIComponent(dataId);
        const encodedToken = encodeURIComponent(pageToken);
        const pb = [
            `!1m6!1s${encodedId}`,
            '!6m4!4m1!1e1!4m1!1e3',
            `!2m2!1i${pageSize}!2s${encodedToken}`,
            `!5m2!1s${requestId}!7e81`,
            '!8m9!2b1!3b1!5b1!7b1!12m4!1b1!2b1!4m1!1e1!11m0!13m1!1e1',
        ].join('');

        return this.requestText(
            this.buildQueryUrl(REVIEWS_BASE, { authuser: '0', hl: 'en', pb }),
            refererUrl,
        );
    }

    /**
     * Loads the full authenticated place preview (reviews + rich details).
     * Fetches the public place page, then replays Google's preload preview URL with shared cookies.
     */
    async fetchRichPlacePreview(
        place: Pick<PlaceRecord, 'title' | 'dataId' | 'latitude' | 'longitude' | 'placeUrl' | 'sourceUrl'>,
        _language = 'en',
        _country = 'us',
    ): Promise<{ preview: string; pageHtml: string; referer: string }> {
        const referer =
            buildPlacePageUrl(place) ?? place.placeUrl ?? place.sourceUrl ?? 'https://www.google.com/maps/';
        const proxyUrl = await this.getProxyUrl?.();
        const jar = new CookieJar();

        const pageResponse = await gotScraping({
            url: referer,
            proxyUrl,
            cookieJar: jar,
            headers: {
                Accept: 'text/html,application/xhtml+xml',
                'Accept-Language': 'en-US,en;q=0.9',
            },
            responseType: 'text',
            timeout: { request: 45_000 },
            throwHttpErrors: false,
            followRedirect: true,
            retry: { limit: 0 },
        });

        if ((pageResponse.statusCode ?? 0) >= 400) {
            throw new MapsApiError(`Place page failed (HTTP ${pageResponse.statusCode})`, referer, pageResponse.statusCode);
        }

        const pageHtml = pageResponse.body as string;
        const previewPath = extractPreviewPathFromHtml(pageHtml);
        if (!previewPath) {
            throw new MapsApiError('Could not find authenticated preview URL on place page', referer, 400, false);
        }

        const previewResponse = await gotScraping({
            url: `https://www.google.com${previewPath}`,
            proxyUrl,
            cookieJar: jar,
            headers: {
                Accept: '*/*',
                'Accept-Language': 'en-US,en;q=0.9',
                Referer: referer,
            },
            responseType: 'text',
            timeout: { request: 45_000 },
            throwHttpErrors: false,
            followRedirect: true,
            retry: { limit: 0 },
        });

        const status = previewResponse.statusCode ?? 0;
        const preview = previewResponse.body as string;
        if (status >= 400 || !preview.startsWith(')]}')) {
            throw new MapsApiError(`Authenticated preview failed (HTTP ${status})`, previewPath, status, status >= 500);
        }

        return { preview, pageHtml, referer };
    }

    /** Lightweight Maps place page HTML (mailto links, no authenticated preview). */
    async fetchPlacePageHtml(
        place: Pick<PlaceRecord, 'title' | 'dataId' | 'latitude' | 'longitude' | 'placeUrl' | 'sourceUrl'>,
    ): Promise<string | null> {
        const url = buildPlacePageUrl(place) ?? place.placeUrl ?? place.sourceUrl;
        if (!url) return null;

        try {
            const proxyUrl = await this.getProxyUrl?.();
            const response = await gotScraping({
                url,
                proxyUrl,
                headers: {
                    Accept: 'text/html,application/xhtml+xml',
                    'Accept-Language': 'en-US,en;q=0.9',
                },
                responseType: 'text',
                timeout: { request: 15_000 },
                throwHttpErrors: false,
                followRedirect: true,
                retry: { limit: 0 },
            });

            if ((response.statusCode ?? 0) >= 400) return null;
            const body = response.body as string;
            return body.length > 500_000 ? body.slice(0, 500_000) : body;
        } catch {
            return null;
        }
    }

    /** Lightweight homepage fetch for email discovery. */
    async fetchWebsiteHtml(websiteUrl: string): Promise<string | null> {
        const normalized = normalizeWebsiteUrl(websiteUrl);
        if (!normalized) return null;

        try {
            const proxyUrl = await this.getProxyUrl?.();
            const response = await gotScraping({
                url: normalized,
                proxyUrl,
                headers: {
                    Accept: 'text/html',
                    'Accept-Language': 'en-US,en;q=0.9',
                },
                responseType: 'text',
                timeout: { request: 12_000 },
                throwHttpErrors: false,
                followRedirect: true,
                retry: { limit: 0 },
            });

            if ((response.statusCode ?? 0) >= 400) return null;
            const body = response.body as string;
            return body.length > 500_000 ? body.slice(0, 500_000) : body;
        } catch {
            return null;
        }
    }

    async fetchPlaceByUrl(url: string, language = 'en', country = 'us'): Promise<string> {
        const resolved = await this.resolveUrl(url);
        if (!isGoogleMapsUrl(resolved)) {
            throw new MapsApiError('Not a Google Maps URL', resolved, 400, false);
        }

        const parsed = parseMapsUrl(resolved);
        if (!parsed.dataId || parsed.latitude == null || parsed.longitude == null) {
            throw new MapsApiError('Could not extract place identifiers from URL', resolved, 400, false);
        }

        return this.fetchPlacePreview({
            dataId: parsed.dataId,
            title: parsed.title ?? 'place',
            latitude: parsed.latitude,
            longitude: parsed.longitude,
            kgId: parsed.kgId,
            language,
            country,
        });
    }
}