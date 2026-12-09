/**
 * Collection client for Zillow. Rotates proxy sessions on each blocked
 * attempt (same pattern as the other production scrapers).
 *
 * All thrown errors are structured; user-facing text is produced exclusively
 * by utils/safeLog.ts so URLs and hosts never reach logs or output.
 */

import { gotScraping, type OptionsInit, type Response } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { buildProxyUrl, nextSessionId, type ProxyEnvConfig } from './proxy.js';

const BASE_URL = 'https://www.zillow.com';
const API_BASE_URL = 'https://www.zillow.com/graphql';
const DEFAULT_RETRIES = 16;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRY_DELAY_MS = 500;

/**
 * Structured error for collection failures.
 * The message never contains a URL, host, or parameters.
 */
export class ZillowClientError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = 'ZillowClientError';
  }
}

export interface ZillowClientOptions {
  proxy?: ProxyEnvConfig;
  /** Externally supplied proxy URL supplier (Apify proxy on the platform). */
  getProxyUrl?: () => Promise<string | undefined>;
  sessionId?: string;
  timeout?: number;
  retries?: number;
  retryDelayMs?: number;
  log?: (message: string) => void;
}

const HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'none',
  'sec-fetch-user': '?1',
  'Upgrade-Insecure-Requests': '1',
};

export class ZillowClient {
  private readonly retries: number;
  private readonly retryDelayMs: number;
  private readonly timeout: number;
  private readonly proxy?: ProxyEnvConfig;
  private readonly getProxyUrl?: () => Promise<string | undefined>;
  private cookieJar: CookieJar;
  private readonly log?: (message: string) => void;
  private requestCount = 0;

  constructor(options: ZillowClientOptions = {}) {
    this.retries = options.retries ?? DEFAULT_RETRIES;
    this.retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
    this.timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
    this.proxy = options.proxy;
    this.getProxyUrl = options.getProxyUrl;
    this.cookieJar = new CookieJar();
    this.log = options.log;
  }

  /** Fresh sticky session each attempt — burned sessions must not be reused. */
  private async nextProxyUrl(): Promise<string | undefined> {
    if (this.getProxyUrl) {
      try {
        return (await this.getProxyUrl()) ?? undefined;
      } catch {
        return undefined;
      }
    }
    if (!this.proxy) return undefined;
    return buildProxyUrl(this.proxy, { session: nextSessionId() });
  }

  private async baseOptions(extra?: OptionsInit): Promise<OptionsInit> {
    const proxyUrl = await this.nextProxyUrl();
    return {
      timeout: { request: this.timeout, connect: 8_000 },
      throwHttpErrors: false,
      responseType: 'text',
      headerGeneratorOptions: {
        browsers: [{ name: 'chrome', minVersion: 120, maxVersion: 129 }],
        devices: ['desktop'],
        operatingSystems: ['windows'],
      },
      http2: false,
      followRedirect: true,
      retry: { limit: 0 },
      ...(proxyUrl ? { proxyUrl } : {}),
      ...extra,
    };
  }

  private resetSession(): void {
    this.cookieJar = new CookieJar();
  }

  /**
   * Check if the response looks like a bot block.
   */
  private looksLikeBlock(body: string): boolean {
    if (!body || body.length < 500) return true;
    const isDeniedPage =
      body.includes('Access to this page has been denied') &&
      body.includes('_pxAppId');
    const isCfChallenge =
      body.includes('Checking your browser') && body.includes('cf-chl');
    if (isDeniedPage || isCfChallenge) return true;
    return false;
  }

  /**
   * Race a collection attempt against the deadline. The thunk keeps got's
   * overload resolution out of the picture; T is asserted by the caller to
   * match the response shape produced by our fixed options (promise form,
   * never the stream form).
   */
  private async raceRequest<T>(send: () => unknown): Promise<T> {
    return await Promise.race([
      send() as PromiseLike<T>,
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error('deadline exceeded')),
          this.timeout + 2_000,
        ),
      ),
    ]);
  }

  /** Establish a clean connection state before the first attempt when requested. */
  private async warmSession(): Promise<void> {
    try {
      const response = await this.raceRequest<Response<string>>(
        async () => gotScraping({
          url: BASE_URL,
          ...(await this.baseOptions()),
          responseType: 'text' as const,
          headers: HEADERS,
          cookieJar: this.cookieJar,
        }),
      );
      const status = response.statusCode ?? 0;
      if (status >= 200 && status < 400) {
        this.log?.('Connection ready');
      } else {
        this.resetSession();
        this.log?.('Connection reset — retrying');
      }
    } catch {
      this.resetSession();
    }
  }

  /**
   * Fetch a page as HTML with retry + fresh proxy session each attempt.
   */
  async fetchHtml(
    url: string,
    opts?: { expect?: string; warmup?: boolean },
  ): Promise<string> {
    for (let attempt = 1; attempt <= this.retries; attempt += 1) {
      if (opts?.warmup && attempt === 1) {
        await this.warmSession();
      }

      try {
        const response = await this.raceRequest<Response<string>>(
          async () => gotScraping({
            url,
            ...(await this.baseOptions()),
            responseType: 'text' as const,
            headers: HEADERS,
            cookieJar: this.cookieJar,
          }),
        );

        const status = response.statusCode ?? 0;
        const body = String(response.body ?? '');

        if (status === 429 || status === 503 || status === 502) {
          this.log?.(
            `Temporarily busy (status ${status}) — retrying (${attempt}/${this.retries})`,
          );
          this.resetSession();
          await this.sleep(this.retryDelayMs * attempt + Math.floor(Math.random() * 400));
          continue;
        }

        const blocked =
          status >= 400 ||
          this.looksLikeBlock(body) ||
          (opts?.expect ? !body.includes(opts.expect) : false);

        if (blocked) {
          this.log?.(
            `Temporary issue (status ${status}) — retrying (${attempt}/${this.retries})`,
          );
          this.resetSession();
          await this.sleep(this.retryDelayMs * attempt + Math.floor(Math.random() * 400));
          continue;
        }

        this.requestCount += 1;
        return body;
      } catch {
        this.log?.(
          `Connection failed — retrying (${attempt}/${this.retries})`,
        );
        this.resetSession();
        await this.sleep(this.retryDelayMs * attempt);
      }
    }

    throw new ZillowClientError(
      `Collection failed after ${this.retries} attempts.`,
      undefined,
      false,
    );
  }

  /**
   * Fetch JSON from Zillow's GraphQL API.
   */
  async fetchGraphQL<T>(
    operationName: string,
    variables: Record<string, unknown>,
    queryId: string,
  ): Promise<T> {
    const body = {
      operationName,
      variables,
      query: queryId,
    };

    for (let attempt = 1; attempt <= this.retries; attempt += 1) {
      try {
        const response = await this.raceRequest<Response>(
          async () => gotScraping({
            url: API_BASE_URL,
            ...(await this.baseOptions()),
            responseType: 'json' as const,
            method: 'POST',
            body: JSON.stringify(body),
            headers: {
              ...HEADERS,
              'Content-Type': 'application/json',
              Accept: '*/*',
              'zpx-client-id': 'znav-web',
              'x-zillow-client-id': 'znav-web',
            },
            cookieJar: this.cookieJar,
          }),
        );

        const status = response.statusCode ?? 0;

        if (status === 429 || status === 503 || status === 502) {
          this.log?.(
            `Temporarily busy (status ${status}) — retrying (${attempt}/${this.retries})`,
          );
          this.resetSession();
          await this.sleep(this.retryDelayMs * attempt);
          continue;
        }

        if (status !== 200) {
          this.log?.(
            `Unexpected status ${status} — retrying (${attempt}/${this.retries})`,
          );
          this.resetSession();
          await this.sleep(this.retryDelayMs * attempt);
          continue;
        }

        this.requestCount += 1;
        return response.body as T;
      } catch {
        this.log?.(
          `Data lookup failed — retrying (${attempt}/${this.retries})`,
        );
        this.resetSession();
        await this.sleep(this.retryDelayMs * attempt);
      }
    }

    throw new ZillowClientError(
      `Data lookup failed after ${this.retries} attempts.`,
      undefined,
      false,
    );
  }

  /**
   * Fetch JSON from any URL.
   */
  async fetchJson<T>(url: string): Promise<T> {
    for (let attempt = 1; attempt <= this.retries; attempt += 1) {
      try {
        const response = await this.raceRequest<Response>(
          async () => gotScraping({
            url,
            ...(await this.baseOptions()),
            responseType: 'json' as const,
            headers: {
              ...HEADERS,
              Accept: 'application/json',
            },
            cookieJar: this.cookieJar,
          }),
        );

        const status = response.statusCode ?? 0;

        if (status === 429 || status === 503 || status === 502) {
          this.log?.(
            `Temporarily busy (status ${status}) — retrying (${attempt}/${this.retries})`,
          );
          this.resetSession();
          await this.sleep(this.retryDelayMs * attempt);
          continue;
        }

        if (status !== 200) {
          this.log?.(
            `Unexpected status ${status} — retrying (${attempt}/${this.retries})`,
          );
          this.resetSession();
          await this.sleep(this.retryDelayMs * attempt);
          continue;
        }

        this.requestCount += 1;
        return response.body as T;
      } catch {
        this.log?.(
          `Connection failed — retrying (${attempt}/${this.retries})`,
        );
        this.resetSession();
        await this.sleep(this.retryDelayMs * attempt);
      }
    }

    throw new ZillowClientError(
      `Collection failed after ${this.retries} attempts.`,
      undefined,
      false,
    );
  }

  /**
   * Fetch an external website's HTML (for contact extraction from agent/brokerage sites).
   */
  async fetchWebsiteHtml(url: string): Promise<string | null> {
    let target = url.trim();
    if (!target.startsWith('http')) target = `https://${target}`;
    if (target.includes('zillow.com') || target.includes('trulia.com')) return null;

    try {
      const response = await this.raceRequest<Response<string>>(
        async () => gotScraping({
          url: target,
          ...(await this.baseOptions({ timeout: { request: 15_000, connect: 8_000 } })),
          responseType: 'text' as const,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
          },
        }),
      );

      if ((response.statusCode ?? 0) >= 400) return null;
      const body = String(response.body ?? '');
      this.requestCount += 1;
      return body.length > 500_000 ? body.slice(0, 500_000) : body;
    } catch {
      return null;
    }
  }

  get totalRequests(): number {
    return this.requestCount;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
