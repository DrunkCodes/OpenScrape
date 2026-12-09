/**
 * proxy.ts — sticky residential proxy sessions.
 *
 * Username format:  <login>__cr.<country>__sessid.<sessionId>
 * A sticky session keeps the same exit IP across a batch. Rotating the session
 * id yields a fresh IP; rotating the country moves to a different country pool
 * (used when a search engine keeps serving bot-check pages).
 */
import { ResolvedProxy } from './types.js';

/** Country pools to cycle through when a search engine blocks the current one. */
const COUNTRY_POOL = ['us', 'gb', 'de', 'ca', 'nl', 'fr', 'es', 'it', 'pl', 'se', 'no', 'fi', 'dk', 'au'];

/** Session/country rotation must be encoded the way each provider expects. */
function detectProvider(host: string): 'apify' | 'dataimpulse' | 'generic' {
    const h = host.toLowerCase();
    if (h.includes('apify')) return 'apify';
    if (h.includes('dataimpulse')) return 'dataimpulse';
    return 'generic';
}

export class ProxySession {
  private sessionId: number;
  private country: string;

  constructor(private readonly proxy: ResolvedProxy | null, seedSessionId?: number) {
    this.sessionId = seedSessionId ?? Math.floor(Math.random() * 1_000_000_000);
    this.country = proxy?.country || 'us';
  }

  get enabled(): boolean {
    return this.proxy !== null;
  }

  /** Rotate the sticky session → new exit IP (same country pool). */
  rotateSession(): void {
    this.sessionId = Math.floor(Math.random() * 1_000_000_000);
  }

  /** Move to the next country pool AND a fresh session id. */
  rotateCountry(): void {
    const idx = COUNTRY_POOL.indexOf(this.country);
    this.country = COUNTRY_POOL[(idx + 1) % COUNTRY_POOL.length] ?? 'us';
    this.rotateSession();
  }    /** The proxy URL string got-scraping expects, or undefined for direct. */
    proxyUrl(): string | undefined {
        const p = this.proxy;
        if (!p) return undefined;
        const hostPart = `${p.host}:${p.port}`;
        const provider = detectProvider(p.host);
        if (provider === 'apify') {
            // Apify encodes everything as comma-separated username parameters
            // (password stays the API key). Drop any session/country params
            // that arrived in the username, then add our rotating ones.
            const params = p.username
                .split(',')
                .map((part) => part.trim())
                .filter((part) => part && !/^(session-|country-)/i.test(part));
            params.push(`session-${this.sessionId}`);
            if (this.country) params.push(`country-${this.country.toLowerCase()}`);
            return `http://${params.join(',')}:${p.password}@${hostPart}`;
        }
        if (provider === 'dataimpulse') {
            // DataImpulse: <user>__cr.<country>__sessid.<id> and the key as password.
            const username = `${p.username ?? ''}__cr.${this.country}__sessid.${this.sessionId}`;
            return `http://${encodeURIComponent(username)}:${encodeURIComponent(p.password ?? '')}@${hostPart}`;
        }
        // Generic providers: keep the legacy suffix style; without a username,
        // pass only credentials.
        let auth = '';
        if (p.username) {
            auth = `${p.username}__cr.${this.country}__sessid.${this.sessionId}:${p.password}`;
        } else {
            auth = p.password ? `:${p.password}` : '';
        }
        return `http://${auth}@${hostPart}`;
    }
}
