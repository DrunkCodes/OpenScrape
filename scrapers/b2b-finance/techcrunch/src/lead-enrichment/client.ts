/**
 * client.ts — the single HTTP layer. got-scraping + optional sticky proxy.
 *
 * Rules from the spec:
 *  - throwHttpErrors: false — interpret status codes manually
 *  - one shared agent, keep-alive
 *  - per-kind timeouts (search 10s / website 12s / crawl 10s)
 *  - on 403/429 or empty SERP: rotate session/country and retry once
 *  - bodies truncated to MAX_BODY_BYTES to protect memory
 */
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { ProxySession } from './proxy.js';
import { BudgetTracker, FetchKind } from './budget.js';
import { ResolvedProxy } from './types.js';

export const MAX_BODY_BYTES = 600_000;

export interface FetchResult {
  ok: boolean;
  statusCode: number;
  body: string;
  finalUrl: string;
  finalDomain: string | null;
  truncated: boolean;
}

export interface FetchOptions {
  kind: FetchKind;
  /** Explicit timeout override (usually budget.deadlineFor(kind)). */
  timeoutMs?: number;
  /** Set false to skip the 403/429 session-rotate retry. */
  retryOnBlock?: boolean;
  maxBytes?: number;
}

export class HttpClient {
  private readonly session: ProxySession;
  private readonly direct: boolean;
  private readonly jar = new CookieJar();

  constructor(proxy: ResolvedProxy | null, private readonly budget: BudgetTracker) {
    this.session = new ProxySession(proxy);
    this.direct = !proxy;
  }

  get proxyEnabled(): boolean {
    return !this.direct;
  }

  rotateSession(): void {
    this.session.rotateSession();
    // New exit IP → drop any challenge cookies the previous IP accumulated.
    this.jar.removeAllCookies();
  }

  rotateCountry(): void {
    this.session.rotateCountry();
    this.jar.removeAllCookies();
  }

  /** Issue one HTTP GET with budget gating. Returns a neutral result on failure. */
  async fetch(url: string, opts: FetchOptions): Promise<FetchResult> {
    if (!this.budget.canFetch(opts.kind)) {
      return { ok: false, statusCode: 0, body: '', finalUrl: url, finalDomain: null, truncated: false };
    }
    this.budget.reserve();

    const timeoutMs = opts.timeoutMs ?? this.budget.deadlineFor(opts.kind);
    const maxBytes = opts.maxBytes ?? MAX_BODY_BYTES;

    const attempt = async (): Promise<FetchResult> => {
      // Hard deadline: got-scraping's `timeout` option is unreliable through
      // proxies (a hung host can ride 3x past its budget), so abort the request
      // outright with an AbortController — the budget's real kill switch.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = (await gotScraping(url, {
          proxyUrl: this.direct ? undefined : this.session.proxyUrl(),
          throwHttpErrors: false,
          followRedirect: true,
          responseType: 'text',
          encoding: 'utf8',
          timeout: { request: timeoutMs, response: timeoutMs },
          retry: { limit: 0 },
          signal: controller.signal,
          // No custom accept/accept-language headers: got-scraping's stealth
          // defaults are what get us a 200 from DDG/Bing (a custom accept +
          // accept-language combo triggers DDG's 202 bot-check interstitial).
          // A cookie jar keeps session cookies across fetches within the lead.
          cookieJar: this.jar,
          https: { rejectUnauthorized: true },
        })) as { body?: string; statusCode?: number; url?: string };
        const body = typeof res.body === 'string' ? res.body : String(res.body ?? '');
        const truncated = body.length > maxBytes;
        return {
          // 202 is a bot-check interstitial — treat it as a block, not success.
          ok: res.statusCode !== undefined && res.statusCode >= 200 && res.statusCode < 300 && res.statusCode !== 202,
          statusCode: res.statusCode ?? 0,
          body: truncated ? body.slice(0, maxBytes) : body,
          finalUrl: res.url ?? url,
          finalDomain: (() => {
            try {
              return new URL(res.url ?? url).hostname.replace(/^www\./, '');
            } catch {
              return null;
            }
          })(),
          truncated,
        };
      } catch (err) {
        // DNS/connection errors and aborts land here — treat as a failed fetch.
        return { ok: false, statusCode: 0, body: '', finalUrl: url, finalDomain: null, truncated: false };
      } finally {
        clearTimeout(timer);
      }
    };

    let res = await attempt();

    // Retry through a fresh session/IP on server-side blocks (403/429),
    // bot-check interstitials (202) and silent transport failures (0) —
    // all are the same "this exit IP is burnt" signal through residential hops.
    const blocked = res.statusCode === 403 || res.statusCode === 429 || res.statusCode === 202 || res.statusCode === 0;
    if (blocked && opts.retryOnBlock !== false && !this.direct) {
      this.session.rotateSession();
      if (this.budget.canFetch(opts.kind)) {
        this.budget.reserve();
        res = await attempt();
      }
    }
    return res;
  }

  /** Convenience for callers that want just the body. */
  async fetchBody(url: string, kind: FetchKind): Promise<string> {
    const res = await this.fetch(url, { kind });
    return res.body;
  }
}
