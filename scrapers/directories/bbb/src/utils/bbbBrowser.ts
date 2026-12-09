/**
 * Profile collection session.
 *
 * Business profile pages sit behind an interactive site-level challenge that a
 * plain request cannot pass, so one warmed browser session is used as the
 * transport. The session is prepared once (a single challenge clearance), then
 * profile documents are read with parallel in-session requests — no page
 * navigation, no rendering — which is fast and keeps the challenge solved.
 *
 * Blocked sessions are detected quickly and replaced, so a bad connection
 * costs seconds instead of minutes. Every read is isolated and the whole
 * module never throws; missing profiles simply stay missing.
 */

import type { Browser, BrowserContext, Page } from 'playwright';
import { extractStateObject } from './bbbClient.js';
import { safeErrorMessage } from './safeLog.js';
import { PROFILE_FETCH_CONCURRENCY } from './concurrency.js';

const BASE = 'https://www.bbb.org';
const BROWSER_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const NAV_TIMEOUT_MS = 30_000;
const CHALLENGE_WAIT_MS = 15_000;
const TITLE_TIMEOUT_MS = 5_000;
const FETCH_TIMEOUT_MS = 15_000;
const CHUNK_TIMEOUT_MS = 20_000;
/** Small pause between chunk bursts so reads never look like scraping. */
const CHUNK_PAUSE_MS = 350;
/** Fresh sessions to draw when the challenge will not clear on warm-up. */
const SESSION_ATTEMPTS = 2;
/** Recovery attempts (re-clear or rotate) before a batch gives up. */
const MAX_RECOVERIES = 3;
/** Wall-clock budget for recovering profile reads before returning what we have. */
const PROFILE_BUDGET_MS = 60_000;
/** Misses worth a navigation fallback before rotating the session. */
const NAV_FALLBACK_MAX = 4;
/** How long a fallback navigation waits for the profile state to appear. */
const NAV_STATE_WAIT_MS = 8_000;

interface BbbBrowserOptions {
    /** Returns a full proxy URL (with inline auth) or undefined for a direct connection. */
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

function toPlaywrightProxy(proxyUrl: string): { server: string; username?: string; password?: string } {
    try {
        const u = new URL(proxyUrl);
        const descriptor: { server: string; username?: string; password?: string } = {
            server: `${u.protocol}//${u.host}`,
        };
        if (u.username) descriptor.username = decodeURIComponent(u.username);
        if (u.password) descriptor.password = decodeURIComponent(u.password);
        return descriptor;
    } catch {
        return { server: proxyUrl };
    }
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function isChallengeTitle(title: string): boolean {
    return /just a moment|attention required|verifying|checking your browser/i.test(title);
}

interface RawProfileFetch {
    url: string;
    status: number;
    html: string;
}

const TIMED_OUT = '__TIMED_OUT__';

export class BbbBrowser {
    private getProxyUrl: () => Promise<string | undefined>;
    private log: (message: string) => void;
    private browser: Browser | null = null;
    private context: BrowserContext | null = null;
    private page: Page | null = null;
    private launching: Promise<void> | null = null;
    private recovering: Promise<void> | null = null;

    constructor(opts: BbbBrowserOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    /** True when a prepared session page is available. */
    private hasLivePage(): boolean {
        return Boolean(this.page && !this.page.isClosed());
    }

    /**
     * Return the prepared session page, launching and warming the session on
     * first use. Search-only runs never call this, so no browser starts.
     */
    private async ensureReady(): Promise<Page> {
        if (this.hasLivePage()) return this.page as Page;
        if (this.launching) {
            await this.launching.catch(() => undefined);
            if (this.hasLivePage()) return this.page as Page;
        }
        this.launching = this.launchFreshSession();
        try {
            await this.launching;
        } finally {
            this.launching = null;
        }
        if (!this.hasLivePage()) throw new Error('session unavailable');
        return this.page as Page;
    }

    /**
     * Start fresh sessions until the warm-up challenge clears. Each attempt
     * draws a new connection, so a blocked one is simply replaced.
     */
    private async launchFreshSession(): Promise<void> {
        for (let attempt = 1; attempt <= SESSION_ATTEMPTS; attempt += 1) {
            const cleared = await this.launchSession();
            if (cleared) return;
            this.log('Session challenge did not clear — refreshing…');
            await this.closeSession();
        }
    }

    /** Returns true when the session warmed up and the challenge cleared. */
    private async launchSession(): Promise<boolean> {
        const { chromium } = await import('playwright');
        const proxyUrl = await this.getProxyUrl().catch(() => undefined);
        this.log('Preparing profile session…');
        const browser = await chromium.launch({
            headless: true,
            args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled'],
        });
        const context = await browser.newContext({
            proxy: proxyUrl ? toPlaywrightProxy(proxyUrl) : undefined,
            userAgent: BROWSER_UA,
            locale: 'en-US',
            extraHTTPHeaders: { 'Accept-Language': 'en-US,en;q=0.9' },
        });
        this.browser = browser;
        this.context = context;

        const page = await context.newPage();
        this.page = page;
        await this.withTimeout(
            page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS }).catch(() => undefined),
            NAV_TIMEOUT_MS + 5_000,
            undefined,
        );
        const cleared = await this.waitForChallenge(page, CHALLENGE_WAIT_MS);
        if (cleared) this.log('Profile session ready');
        return cleared;
    }

    /**
     * Wait until the interactive challenge is no longer showing. Returns false
     * when the page is stuck or the challenge remains at the deadline.
     */
    private async waitForChallenge(page: Page, timeoutMs: number): Promise<boolean> {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            const { title, timedOut } = await this.readTitle(page);
            if (timedOut) return false;
            if (!isChallengeTitle(title)) return true;
            await sleep(500);
        }
        return false;
    }

    /** Read the page title with a hard bound; flags a page that never answers. */
    private async readTitle(page: Page): Promise<{ title: string; timedOut: boolean }> {
        const title = await this.withTimeout(
            page
                .title()
                .then((value) => value)
                .catch(() => ''),
            TITLE_TIMEOUT_MS,
            TIMED_OUT,
        );
        if (title === TIMED_OUT) return { title: '', timedOut: true };
        return { title, timedOut: false };
    }

    /** Prepare the session ahead of the first profile read. Never throws. */
    async warmUp(): Promise<void> {
        await this.ensureReady().catch(() => undefined);
    }

    /** Proxy getter shared with parallel side requests (website email discovery). */
    async proxyUrl(): Promise<string | undefined> {
        return this.getProxyUrl().catch(() => undefined);
    }

    /**
     * Read business profiles over the prepared session, in parallel batches.
     * Returns a map of profile URL → parsed profile object. Missing profiles
     * are absent from the map; this method never throws.
     */
    async fetchProfiles(urls: readonly string[]): Promise<Map<string, Record<string, unknown>>> {
        const out = new Map<string, Record<string, unknown>>();
        let pending = [...new Set(urls.filter((u) => !!u))];
        if (!pending.length) return out;

        /** Read every pending URL once on the current session. Returns hits. */
        const runPass = async (): Promise<number> => {
            let page: Page;
            try {
                page = await this.ensureReady();
            } catch (error) {
                this.log(safeErrorMessage(error, 'Profile session unavailable — profiles will be skipped for now'));
                pending = [];
                return 0;
            }

            const misses: string[] = [];
            let hits = 0;
            let attempted = 0;
            for (let i = 0; i < pending.length; i += PROFILE_FETCH_CONCURRENCY) {
                // A session that is challenged or stuck cannot serve reads —
                // stop the pass immediately so it can be replaced.
                const probe = await this.readTitle(page);
                if (probe.timedOut || isChallengeTitle(probe.title)) break;
                if (i > 0) await sleep(CHUNK_PAUSE_MS);

                const chunk = pending.slice(i, i + PROFILE_FETCH_CONCURRENCY);
                attempted = i + chunk.length;
                const results = await this.fetchChunk(page, chunk);
                for (const result of results) {
                    const profile = result.html ? this.parseProfile(result.html) : null;
                    if (profile) {
                        out.set(result.url, profile);
                        hits += 1;
                    } else {
                        misses.push(result.url);
                    }
                }
                // Not a single profile came back: the session is not serving
                // reads (challenge pages arrive as HTML too). Stop the pass.
                if (!results.some((result) => result.html && this.parseProfile(result.html))) break;
            }
            pending = [...misses, ...pending.slice(attempted)];
            return hits;
        };

        // Pass 1: current session.
        const firstPassHits = await runPass();

        // Some pages reject in-session reads yet load fine as a navigation.
        // Recover the few misses that way before touching the session.
        if (pending.length && pending.length <= NAV_FALLBACK_MAX) {
            const remaining: string[] = [];
            for (const url of pending) {
                const profile = await this.fetchViaNavigation(url);
                if (profile) out.set(url, profile);
                else remaining.push(url);
            }
            pending = remaining;
        }

        // A session with zero hits is a blocked session — rotate immediately.
        // A partially working session gets a cheap re-clear first. Attempts are
        // counted so recovery can never loop forever.
        let recoveries = 0;
        const budgetDeadline = Date.now() + PROFILE_BUDGET_MS;
        while (pending.length && recoveries < MAX_RECOVERIES && Date.now() < budgetDeadline) {
            const mode: 'reclear' | 'rotate' = firstPassHits > 0 && recoveries === 0 ? 'reclear' : 'rotate';
            recoveries += 1;
            await this.recoverSession(mode).catch(() => undefined);
            await runPass();
        }

        return out;
    }

    /** Single-profile helper (kept for one-off URL collection). */
    async getBusinessProfile(profileUrl: string): Promise<Record<string, unknown> | null> {
        const profiles = await this.fetchProfiles([profileUrl]);
        return profiles.get(profileUrl) ?? null;
    }

    /**
     * Parallel in-session document reads: same session, same cookies, no page
     * navigation or rendering. A whole chunk runs inside one page call — the
     * fastest and most stable shape for the browser transport.
     */
    private async fetchChunk(page: Page, urls: string[]): Promise<RawProfileFetch[]> {
        const fallback = urls.map((url) => ({ url, status: 0, html: '' }));
        try {
            const call = page.evaluate<RawProfileFetch[], { urls: string[]; timeoutMs: number; referrer: string }>(
                async ({ urls: list, timeoutMs, referrer }) =>
                    Promise.all(
                        list.map(async (target) => {
                            try {
                                const res = await fetch(target, {
                                    credentials: 'include',
                                    referrer,
                                    headers: {
                                        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
                                    },
                                    signal: AbortSignal.timeout(timeoutMs),
                                });
                                const text = await res.text();
                                return { url: target, status: res.status, html: text };
                            } catch {
                                return { url: target, status: 0, html: '' };
                            }
                        }),
                    ),
                { urls, timeoutMs: FETCH_TIMEOUT_MS, referrer: `${BASE}/` },
            );
            return await this.withTimeout(call, CHUNK_TIMEOUT_MS, fallback);
        } catch {
            return fallback;
        }
    }

    /**
     * Navigation fallback: some pages answer a plain read with a site-level
     * challenge yet load for a real page visit. One bounded attempt per URL;
     * never throws.
     */
    private async fetchViaNavigation(url: string): Promise<Record<string, unknown> | null> {
        const context = this.context;
        if (!context) return null;
        let page: Page | null = null;
        try {
            page = await context.newPage();
            await this.withTimeout(
                page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS }).catch(() => undefined),
                NAV_TIMEOUT_MS + 5_000,
                undefined,
            );
            const deadline = Date.now() + NAV_STATE_WAIT_MS;
            while (Date.now() < deadline) {
                const profile = await this.readProfileViaPage(page);
                if (profile) return profile;
                await sleep(400);
            }
            return null;
        } catch {
            return null;
        } finally {
            if (page) await this.withTimeout(page.close().catch(() => undefined), 5_000, undefined);
        }
    }

    /** Read the embedded profile from the current page (bounded). */
    private async readProfileViaPage(page: Page): Promise<Record<string, unknown> | null> {
        return this.withTimeout(
            page
                .evaluate(() => {
                    const state = (globalThis as unknown as { __PRELOADED_STATE__?: { businessProfile?: unknown } })
                        .__PRELOADED_STATE__;
                    const profile = state?.businessProfile;
                    return profile && typeof profile === 'object' ? (profile as Record<string, unknown>) : null;
                })
                .catch(() => null),
            TITLE_TIMEOUT_MS,
            null,
        );
    }

    private parseProfile(html: string): Record<string, unknown> | null {
        const state = extractStateObject(html);
        const profile = state?.businessProfile as Record<string, unknown> | undefined;
        return profile && typeof profile === 'object' ? profile : null;
    }

    /**
     * Refresh a session that stopped serving reads. `reclear` first tries a
     * cheap navigation; `rotate` starts a brand-new session. Serialized so
     * parallel workers share one recovery.
     */
    private async recoverSession(mode: 'reclear' | 'rotate'): Promise<void> {
        if (this.recovering) {
            await this.recovering.catch(() => undefined);
            return;
        }
        this.recovering = (async () => {
            if (mode === 'reclear' && this.hasLivePage()) {
                const page = this.page as Page;
                await this.withTimeout(
                    page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS }).catch(() => undefined),
                    NAV_TIMEOUT_MS + 5_000,
                    undefined,
                );
                const cleared = await this.waitForChallenge(page, CHALLENGE_WAIT_MS);
                if (cleared) return;
            }
            await this.rotate();
        })();
        try {
            await this.recovering;
        } finally {
            this.recovering = null;
        }
    }

    private async rotate(): Promise<void> {
        this.log('Refreshing profile session…');
        await this.closeSession();
        await this.launchFreshSession();
    }

    private async closeSession(): Promise<void> {
        const page = this.page;
        const context = this.context;
        const browser = this.browser;
        this.page = null;
        this.context = null;
        this.browser = null;
        // Every close is bounded: a stuck page cannot block a session refresh.
        if (page) await this.withTimeout(page.close().catch(() => undefined), 5_000, undefined);
        if (context) await this.withTimeout(context.close().catch(() => undefined), 5_000, undefined);
        if (browser) await this.withTimeout(browser.close().catch(() => undefined), 10_000, undefined);
    }

    async close(): Promise<void> {
        await this.closeSession().catch(() => undefined);
    }

    /** Bound a single page call so a stuck page can never hang a whole batch. */
    private async withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<T>((resolve) => {
            timer = setTimeout(() => resolve(fallback), ms);
        });
        try {
            return await Promise.race([promise, timeout]);
        } finally {
            if (timer) clearTimeout(timer);
            void promise.catch(() => undefined);
        }
    }
}
