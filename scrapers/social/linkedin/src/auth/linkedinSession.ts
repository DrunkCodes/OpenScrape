import { gotScraping } from 'got-scraping';

/**
 * Holds the authenticated LinkedIn session used for Voyager API calls.
 *
 * LinkedIn's internal Voyager API requires:
 *   - a `li_at` member cookie (from a logged-in session)
 *   - a `JSESSIONID` cookie whose value is ALSO sent as the `csrf-token` header
 *
 * If only `li_at` is supplied, we bootstrap a fresh `JSESSIONID` by hitting the
 * LinkedIn home page and reading the Set-Cookie response.
 */
export interface LinkedInSessionOptions {
    liAt?: string;
    jsessionid?: string;
    getProxyUrl?: () => Promise<string | undefined>;
    log?: (message: string) => void;
}

export interface AuthState {
    cookieHeader: string;
    csrfToken: string;
}

function stripQuotes(value: string): string {
    return value.replace(/^"|"$/g, '');
}

export class LinkedInSession {
    private readonly liAt?: string;
    private jsessionid?: string;
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly log?: (message: string) => void;
    private state: AuthState | null = null;

    constructor(options: LinkedInSessionOptions) {
        this.liAt = options.liAt?.trim().replace(/^li_at=/, '');
        this.jsessionid = options.jsessionid?.trim().replace(/^JSESSIONID=/, '');
        this.getProxyUrl = options.getProxyUrl;
        this.log = options.log;
    }

    get isAuthenticated(): boolean {
        return Boolean(this.liAt);
    }

    private async bootstrapJsessionId(): Promise<string> {
        const proxyUrl = await this.getProxyUrl?.();
        const response = await gotScraping({
            url: 'https://www.linkedin.com/',
            method: 'GET',
            headers: {
                Cookie: `li_at=${this.liAt}`,
            },
            proxyUrl,
            throwHttpErrors: false,
            followRedirect: true,
            timeout: { request: 40_000 },
            retry: { limit: 1 },
        });

        const setCookie = response.headers['set-cookie'];
        const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
        for (const cookie of cookies) {
            const match = /JSESSIONID=("?[^;]+"?)/.exec(cookie);
            if (match) return stripQuotes(match[1]);
        }
        // Fallback: generate an ajax token; LinkedIn accepts a matching cookie/header pair.
        return `ajax:${Date.now()}${Math.floor(Math.random() * 1e9)}`;
    }

    async getAuth(forceRefresh = false): Promise<AuthState> {
        if (!this.liAt) {
            throw new Error(
                'LinkedIn authentication required for this feature. Provide a li_at cookie (input "liAt" or env LINKEDIN_LI_AT).',
            );
        }
        if (this.state && !forceRefresh) return this.state;

        if (!this.jsessionid) {
            this.log?.('Bootstrapping LinkedIn session (JSESSIONID)...');
            this.jsessionid = await this.bootstrapJsessionId();
        }

        const csrfToken = stripQuotes(this.jsessionid);
        const cookieHeader = `li_at=${this.liAt}; JSESSIONID="${csrfToken}"`;
        this.state = { cookieHeader, csrfToken };
        this.log?.('LinkedIn session ready');
        return this.state;
    }

    async invalidate(): Promise<void> {
        this.state = null;
        this.jsessionid = undefined;
    }
}
