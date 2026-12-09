import { gotScraping } from 'got-scraping';
import {
    pickRandom,
    randomAndroidOsVersion,
    randomAndroidVersion,
    randomDeviceId,
    randomMediaCodecs,
    randomQos,
    randomUuid,
    REDDIT_ANDROID_OAUTH_CLIENT_ID,
    REDDIT_GENERIC_WEB_CLIENT_ID,
} from './oauthResources.js';

const AUTH_ENDPOINT = 'https://www.reddit.com';
const TOKEN_REFRESH_BUFFER_SEC = 120;

export interface RedditAuthSession {
    accessToken: string;
    expiresAtMs: number;
    userAgent: string;
    deviceId: string;
    headers: Record<string, string>;
}

export interface RedditAuthOptions {
    getProxyUrl?: () => Promise<string | undefined>;
    redditClientId?: string;
    redditClientSecret?: string;
    log?: (message: string) => void;
}

function basicAuth(clientId: string): string {
    return Buffer.from(`${clientId}:`).toString('base64');
}

function buildAndroidDeviceHeaders(deviceId: string, userAgent: string): Record<string, string> {
    return {
        'User-Agent': userAgent,
        'x-reddit-retry': 'algo=no-retries',
        'x-reddit-compression': '1',
        'x-reddit-qos': randomQos(),
        'x-reddit-media-codecs': randomMediaCodecs(),
        'Content-Type': 'application/json; charset=UTF-8',
        'client-vendor-id': deviceId,
        'X-Reddit-Device-Id': deviceId,
    };
}

function buildGenericWebUserAgent(): string {
    const chromeVersion = 120 + Math.floor(Math.random() * 6);
    return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion}.0.0.0 Safari/537.36`;
}

async function captureRedditDeviceHeaders(
    responseHeaders: Record<string, string | string[] | undefined>,
    headers: Record<string, string>,
): Promise<Record<string, string>> {
    const next = { ...headers };
    const loid = responseHeaders['x-reddit-loid'];
    const session = responseHeaders['x-reddit-session'];
    if (typeof loid === 'string') next['x-reddit-loid'] = loid;
    if (typeof session === 'string') next['x-reddit-session'] = session;
    return next;
}

async function mintAndroidToken(options: RedditAuthOptions): Promise<RedditAuthSession> {
    const deviceId = randomUuid();
    const appVersion = randomAndroidVersion();
    const androidVersion = randomAndroidOsVersion();
    const userAgent = `Reddit/${appVersion}/Android ${androidVersion}`;
    const headers = buildAndroidDeviceHeaders(deviceId, userAgent);
    const proxyUrl = await options.getProxyUrl?.();

    const response = await gotScraping({
        url: `${AUTH_ENDPOINT}/auth/v2/oauth/access-token/loid`,
        method: 'POST',
        headers: {
            ...headers,
            Authorization: `Basic ${basicAuth(REDDIT_ANDROID_OAUTH_CLIENT_ID)}`,
        },
        json: { scopes: ['*', 'email', 'pii'] },
        proxyUrl,
        responseType: 'json',
        timeout: { request: 40_000 },
        retry: { limit: 2 },
    });

    const body = response.body as { access_token?: string; expires_in?: number };
    if (!body.access_token || !body.expires_in) {
        throw new Error('Connection failed — invalid response');
    }

    const mergedHeaders = await captureRedditDeviceHeaders(response.headers, headers);
    options.log?.('Connected successfully');

    return {
        accessToken: body.access_token,
        expiresAtMs: Date.now() + body.expires_in * 1000,
        userAgent,
        deviceId,
        headers: mergedHeaders,
    };
}

async function mintGenericWebToken(options: RedditAuthOptions, clientId = REDDIT_GENERIC_WEB_CLIENT_ID): Promise<RedditAuthSession> {
    const deviceId = randomDeviceId();
    const userAgent = buildGenericWebUserAgent();
    const proxyUrl = await options.getProxyUrl?.();
    const body = `grant_type=https%3A%2F%2Foauth.reddit.com%2Fgrants%2Finstalled_client&device_id=${encodeURIComponent(deviceId)}`;

    const response = await gotScraping({
        url: `${AUTH_ENDPOINT}/api/v1/access_token`,
        method: 'POST',
        headers: {
            Host: 'www.reddit.com',
            'User-Agent': userAgent,
            Accept: '*/*',
            'Accept-Language': 'en-US,en;q=0.5',
            Authorization: `Basic ${basicAuth(clientId)}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Sec-GPC': '1',
            Connection: 'keep-alive',
        },
        body,
        proxyUrl,
        responseType: 'json',
        timeout: { request: 40_000 },
        retry: { limit: 2 },
    });

    const payload = response.body as { access_token?: string; expires_in?: number };
    if (!payload.access_token || !payload.expires_in) {
        throw new Error('Connection failed — invalid response');
    }

    let headers = await captureRedditDeviceHeaders(response.headers, {
        Origin: 'https://www.reddit.com',
        'User-Agent': userAgent,
    });
    headers = { ...headers, 'User-Agent': userAgent };

    options.log?.('Connected successfully');

    return {
        accessToken: payload.access_token,
        expiresAtMs: Date.now() + payload.expires_in * 1000,
        userAgent,
        deviceId,
        headers,
    };
}

async function mintUserCredentialsToken(options: RedditAuthOptions): Promise<RedditAuthSession> {
    const clientId = options.redditClientId?.trim();
    const clientSecret = options.redditClientSecret?.trim();
    if (!clientId || !clientSecret) {
        throw new Error('redditClientId and redditClientSecret are required for user credentials auth');
    }

    const userAgent = `RedditRealTimeData/1.0 by ${clientId}`;
    const proxyUrl = await options.getProxyUrl?.();
    const response = await gotScraping({
        url: `${AUTH_ENDPOINT}/api/v1/access_token`,
        method: 'POST',
        headers: {
            Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': userAgent,
        },
        body: 'grant_type=client_credentials',
        proxyUrl,
        responseType: 'json',
        timeout: { request: 40_000 },
        retry: { limit: 2 },
    });

    const payload = response.body as { access_token?: string; expires_in?: number };
    if (!payload.access_token || !payload.expires_in) {
        throw new Error('Connection failed — invalid response');
    }

    options.log?.('Connected successfully');

    return {
        accessToken: payload.access_token,
        expiresAtMs: Date.now() + payload.expires_in * 1000,
        userAgent,
        deviceId: randomDeviceId(),
        headers: { 'User-Agent': userAgent },
    };
}

export class RedditAuthManager {
    private session: RedditAuthSession | null = null;
    private readonly options: RedditAuthOptions;

    constructor(options: RedditAuthOptions) {
        this.options = options;
    }

    async getSession(forceRefresh = false): Promise<RedditAuthSession> {
        if (
            !forceRefresh &&
            this.session &&
            Date.now() < this.session.expiresAtMs - TOKEN_REFRESH_BUFFER_SEC * 1000
        ) {
            return this.session;
        }

        if (this.options.redditClientId && this.options.redditClientSecret) {
            try {
                this.session = await mintUserCredentialsToken(this.options);
                return this.session;
            } catch {
                this.options.log?.('Custom credentials unavailable — using default connection');
            }
        }

        let lastError: unknown;
        for (let attempt = 0; attempt < 5; attempt += 1) {
            try {
                this.session = await mintAndroidToken(this.options);
                return this.session;
            } catch (error) {
                lastError = error;
                this.options.log?.(`Connection attempt ${attempt + 1}/5 — retrying...`);
            }
        }

        this.options.log?.('Trying alternate connection method...');
        this.session = await mintGenericWebToken(this.options);
        if (!this.session.accessToken) throw lastError ?? new Error('Failed to connect');
        return this.session;
    }

    async invalidate(): Promise<RedditAuthSession> {
        this.session = null;
        return this.getSession(true);
    }
}

export function pickAndroidAppVersion(): string {
    return pickRandom([
        'Version 2024.47.0/Build 2029755',
        'Version 2024.46.0/Build 2012731',
        'Version 2024.45.0/Build 2001943',
    ]);
}
