import { ProxyAgent, fetch, type Dispatcher } from 'undici';
import { extractPlaceData, type PlaceExtracted, type RawPlace } from './mapping.js';
import { readProxyEnv, buildRotatingProxyUrls } from './proxy.js';
import { toSafeErrorMessage } from './actorLog.js';

export interface SearchOptions {
    query: string;
    latitude?: number | null;
    longitude?: number | null;
    language?: string;
    country?: string;
}

export interface GeocodeResult {
    latitude: number;
    longitude: number;
}

export class AppleMapsClient {
    private proxyUrls: string[] = [];
    private proxyIndex = 0;
    private userAgent =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

    constructor(proxyUrls?: string[]) {
        if (proxyUrls && proxyUrls.length > 0) {
            this.proxyUrls = proxyUrls;
        } else {
            const config = readProxyEnv();
            if (config) {
                this.proxyUrls = buildRotatingProxyUrls(config);
            }
        }
    }

    private getNextDispatcher(): Dispatcher | undefined {
        if (!this.proxyUrls.length) return undefined;
        const proxy = this.proxyUrls[this.proxyIndex % this.proxyUrls.length];
        this.proxyIndex += 1;
        try {
            return new ProxyAgent(proxy);
        } catch {
            return undefined;
        }
    }

    /**
     * Compute Apple Cocoa / CoreFoundation epoch timestamp (seconds since Jan 1 2001 UTC).
     */
    private getAppleTimeInfo() {
        const now = new Date();
        const appleTime = Math.floor(Date.now() / 1000) - 978307200;
        const timeRoundedToHour = Math.floor(appleTime / 3600) * 3600;
        const tzOffsetHours = -Math.round(now.getTimezoneOffset() / 60);

        return {
            clientTimeInfo: {
                clientRequestTime: appleTime,
                clientTimezoneOffset: tzOffsetHours,
                clientHourOfDay: now.getHours(),
                clientDayOfWeek: now.getDay(),
            },
            analyticMetadata: {
                appIdentifier: 'com.apple.MapsWeb',
                appMajorVersion: '1',
                appMinorVersion: '1.7.382',
                isInternalInstall: false,
                isFromAPI: false,
                requestTime: {
                    timeRoundedToHour,
                    timezoneOffsetFromGmtInHours: tzOffsetHours,
                },
                serviceTag: { tag: '00000000-0000-0000-0000-000000000000' },
                hardwareModel: 'Windows',
                osVersion: 'Windows NT 10.0',
                productName: 'Windows',
                sessionId: {
                    high: Math.floor(Math.random() * 1000000000000000),
                    low: Math.floor(Math.random() * 1000000000000000),
                },
                relativeTimestamp: 10.0,
                sequenceNumber: 100000,
            },
        };
    }

    /**
     * Geocode location text to find coordinate anchor.
     */
    async geocodeLocation(locationText: string): Promise<GeocodeResult | null> {
        if (!locationText.trim()) return null;

        // Try Photon geocoding service
        try {
            const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(locationText)}&limit=1`;
            const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
            if (res.ok) {
                const data = (await res.json()) as any;
                const coords = data.features?.[0]?.geometry?.coordinates;
                if (Array.isArray(coords) && coords.length >= 2) {
                    return {
                        longitude: coords[0],
                        latitude: coords[1],
                    };
                }
            }
        } catch {
            /* fall back to Nominatim */
        }

        // Fallback: Nominatim OpenStreetMap
        try {
            const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(locationText)}&format=json&limit=1`;
            const res = await fetch(url, {
                headers: { 'User-Agent': 'AppleMapsRealTimeDataActor/1.0' },
                signal: AbortSignal.timeout(5000),
            });
            if (res.ok) {
                const data = (await res.json()) as any;
                if (Array.isArray(data) && data.length > 0 && data[0].lat && data[0].lon) {
                    return {
                        latitude: Number.parseFloat(data[0].lat),
                        longitude: Number.parseFloat(data[0].lon),
                    };
                }
            }
        } catch {
            /* ignore */
        }

        return null;
    }

    /**
     * Perform live Apple Maps search.
     */
    async searchPlaces(options: SearchOptions): Promise<PlaceExtracted[]> {
        const { query, language = 'en-US' } = options;
        let { latitude, longitude } = options;

        // If coordinates weren't supplied, attempt to resolve them from query
        if (latitude === null || latitude === undefined || longitude === null || longitude === undefined) {
            const inMatch = query.match(/\bin\s+([^,]+(?:,\s*[A-Za-z\s]+)?)/i);
            const nearMatch = query.match(/\bnear\s+([^,]+(?:,\s*[A-Za-z\s]+)?)/i);
            const locText = inMatch ? inMatch[1] : nearMatch ? nearMatch[1] : query;
            const geo = await this.geocodeLocation(locText);
            if (geo) {
                latitude = geo.latitude;
                longitude = geo.longitude;
            } else {
                // Default fallback anchor: Austin, TX center
                latitude = 30.2672;
                longitude = -97.7431;
            }
        }

        const timeData = this.getAppleTimeInfo();

        const payload: Record<string, any> = {
            q: query,
            sll: { lat: latitude, lng: longitude },
            span: { latitudeDelta: 0.15, longitudeDelta: 0.15 },
            ...timeData,
        };

        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            'Accept-Language': `${language},en;q=0.9`,
            'User-Agent': this.userAgent,
            Referer: 'https://maps.apple.com/',
        };

        let lastErr: unknown;
        for (let attempt = 0; attempt < 3; attempt += 1) {
            try {
                const dispatcher = this.getNextDispatcher();
                const res = await fetch('https://maps.apple.com/data/search', {
                    dispatcher,
                    method: 'POST',
                    headers,
                    body: JSON.stringify(payload),
                    signal: AbortSignal.timeout(15_000),
                });

                if (!res.ok) {
                    if (res.status === 429) {
                        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
                        continue;
                    }
                    throw new Error(`Search request returned status ${res.status}`);
                }

                const text = await res.text();
                const data = JSON.parse(text);
                const results: PlaceExtracted[] = [];

                if (Array.isArray(data.mapsResult)) {
                    for (const item of data.mapsResult) {
                        const rawPlace = item.place as RawPlace;
                        if (rawPlace) {
                            const extracted = extractPlaceData(rawPlace);
                            if (extracted) results.push(extracted);
                        }
                    }
                }

                return results;
            } catch (err) {
                lastErr = err;
                await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
            }
        }

        throw new Error(toSafeErrorMessage(lastErr));
    }

    /**
     * Resolve a direct Apple Maps link by fetching the place card HTML and extracting state.
     */
    async resolvePlaceUrl(url: string): Promise<PlaceExtracted | null> {
        let lastErr: unknown;
        for (let attempt = 0; attempt < 3; attempt += 1) {
            try {
                const dispatcher = this.getNextDispatcher();
                const res = await fetch(url, {
                    dispatcher,
                    headers: {
                        'User-Agent': this.userAgent,
                        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                        'Accept-Language': 'en-US,en;q=0.9',
                    },
                    signal: AbortSignal.timeout(15_000),
                });

                if (!res.ok) {
                    throw new Error(`Place URL returned status ${res.status}`);
                }

                const html = await res.text();
                const scriptRegex = /<script[^>]*>([\s\S]*?)<\/script>/gi;
                let m: RegExpExecArray | null;
                while ((m = scriptRegex.exec(html)) !== null) {
                    if (m[1].includes('placeCache')) {
                        const parsed = JSON.parse(m[1]);
                        const cache = parsed.initialState?.placeCache;
                        if (cache && typeof cache === 'object') {
                            const places = Object.values(cache);
                            if (places.length > 0) {
                                const extracted = extractPlaceData(places[0] as RawPlace);
                                if (extracted) return extracted;
                            }
                        }
                    }
                }

                // If not found in placeCache, try parsing place-id from URL and calling search
                const matchId = url.match(/[?&](?:place-id|auid)=([^&#]+)/i);
                if (matchId) {
                    const placeId = matchId[1];
                    const places = await this.searchPlaces({ query: placeId });
                    if (places.length > 0) return places[0];
                }

                return null;
            } catch (err) {
                lastErr = err;
                await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
            }
        }

        throw new Error(toSafeErrorMessage(lastErr));
    }

    /**
     * Fetch website HTML for contact email & social extraction.
     */
    async fetchWebsiteHtml(websiteUrl: string): Promise<string | null> {
        try {
            const dispatcher = this.getNextDispatcher();
            const res = await fetch(websiteUrl, {
                dispatcher,
                headers: {
                    'User-Agent': this.userAgent,
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'en-US,en;q=0.9',
                },
                signal: AbortSignal.timeout(10_000),
            });
            if (!res.ok) return null;
            return await res.text();
        } catch {
            return null;
        }
    }
}
