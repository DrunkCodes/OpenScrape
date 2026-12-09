/**
 * Run-scoped TikTok signing session.
 *
 * Reality check (live on DataImpulse US):
 *   - Browser XHR returns itemList (msToken + X-Gnarly + cookies present)
 *   - Node got-scraping returns empty body even replaying the exact signed URL
 *     → TLS / client fingerprint binding
 *
 * Working model:
 *   1. Start Chromium on sticky residential IP
 *   2. Harvest live XHR tokens + cookies; log which tokens appeared
 *   3. Validate: Chromium fetch(exactUrl) must return itemList
 *   4. During the run, signed calls use Chromium-backed channel (same session)
 *   5. If dead → close browser, new sticky IP, re-bootstrap
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    SEARCH_ITEM_FULL_PATH,
    RELATED_ITEM_LIST_PATH,
    COMMENT_LIST_PATH,
    USER_DETAIL_PATH,
    CHALLENGE_DETAIL_PATH,
    TIKTOK_WEB_BASE,
} from './constants.js';
import { payloadHasItems, type TikTokClient } from './tiktokClient.js';
import { parseItemList, type TikTokVideo } from './parse.js';
import {
    buildProxyUrl,
    nextRotatingProxyUrl,
    readProxyEnv,
    type ProxyEnvConfig,
} from './proxy.js';
import { ChromiumSignedSession } from './chromiumSigned.js';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

export interface TokenPresence {
    msToken: boolean;
    msTokenLen: number;
    xGnarly: boolean;
    xGnarlyLen: number;
    xDynosaur: boolean;
    deviceId: boolean;
    odinId: boolean;
    cookieCount: number;
    cookieNames: string[];
    apiPath: string | null;
    payloads: number;
}

export interface WorkingTokenReport {
    ok: boolean;
    mode: 'chromium_http' | 'xhr_body_only' | 'failed';
    itemCount: number;
    validatedEndpoint: string;
    tokens: TokenPresence;
    tokensThatWorked: string[];
    stickySessionId: string;
    harvestMs: number;
    validateMs: number;
    sampleVideoIds: string[];
    failReason?: string;
    endpointProbes?: EndpointProbeResult[];
    nodeHttpWorks: boolean;
    chromiumHttpWorks: boolean;
}

export interface EndpointProbeResult {
    name: string;
    path: string;
    ok: boolean;
    statusHint: string;
    itemCount?: number;
    keys?: string[];
}

export interface TokenSessionOptions {
    client: TikTokClient;
    proxyConfig?: ProxyEnvConfig | null;
    region?: string;
    log?: (message: string) => void;
    seedKeywords?: string[];
    seedVideoUrl?: string;
    maxBootstrapAttempts?: number;
    writeDebug?: boolean;
}

function newSessionId(): string {
    return `tt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function redactToken(value: string | null | undefined, keep = 6): string {
    if (!value) return '(none)';
    if (value.length <= keep * 2) return `len=${value.length}`;
    return `${value.slice(0, keep)}…${value.slice(-keep)} (len=${value.length})`;
}

function tokensThatWorkedList(p: TokenPresence): string[] {
    const out: string[] = [];
    if (p.msToken) out.push(`msToken(len=${p.msTokenLen})`);
    if (p.xGnarly) out.push(`X-Gnarly(len=${p.xGnarlyLen})`);
    if (p.xDynosaur) out.push('X-Dynosaur');
    if (p.deviceId) out.push('device_id');
    if (p.odinId) out.push('odinId');
    if (p.cookieCount) out.push(`cookies(${p.cookieCount})`);
    return out;
}

export class TokenSessionManager {
    private readonly client: TikTokClient;
    private proxyConfig: ProxyEnvConfig | null;
    private readonly log: (message: string) => void;
    private stickySessionId: string;
    private lastReport: WorkingTokenReport | null = null;
    private refreshCount = 0;
    private readonly maxBootstrapAttempts: number;
    private readonly writeDebug: boolean;
    private seedKeywords: string[];
    private seedVideoUrl: string;
    private region: string;
    private chromium: ChromiumSignedSession | null = null;
    private lastVideos: TikTokVideo[] = [];
    private lastSignedUrl: string | null = null;
    private lastTokenPresence: TokenPresence | null = null;

    constructor(options: TokenSessionOptions) {
        this.client = options.client;
        this.proxyConfig = options.proxyConfig ?? readProxyEnv();
        this.log = options.log ?? (() => undefined);
        this.stickySessionId = newSessionId();
        this.maxBootstrapAttempts = options.maxBootstrapAttempts ?? 2;
        this.writeDebug = options.writeDebug !== false;
        this.seedKeywords = (options.seedKeywords ?? ['cooking'])
            .map((k) => k.trim())
            .filter(Boolean);
        if (!this.seedKeywords.length) this.seedKeywords = ['cooking'];
        this.seedVideoUrl =
            options.seedVideoUrl ||
            'https://www.tiktok.com/@bankofcyprusofficial/video/7623409201200598294';
        this.region = (options.region ?? 'US').toUpperCase();
    }

    getStickySessionId(): string {
        return this.stickySessionId;
    }

    getLastReport(): WorkingTokenReport | null {
        return this.lastReport;
    }

    getBundle(): { videos: TikTokVideo[] } | null {
        return this.lastVideos.length ? { videos: this.lastVideos } : null;
    }

    getChromium(): ChromiumSignedSession | null {
        return this.chromium;
    }

    getStickyProxyUrl(): string | undefined {
        if (!this.proxyConfig) return undefined;
        return buildProxyUrl(this.proxyConfig, this.stickySessionId);
    }

    rotateIp(): string {
        this.stickySessionId = newSessionId();
        this.log(`Token session: new sticky IP session → ${this.stickySessionId}`);
        return this.stickySessionId;
    }

    bindClientProxy(): void {
        const sticky = this.getStickyProxyUrl();
        this.client.setStickyProxyUrl(sticky);
        this.client.setGetProxyUrl(async () => {
            if (sticky) return sticky;
            if (this.proxyConfig) return nextRotatingProxyUrl(this.proxyConfig);
            return undefined;
        });
    }

    async bootstrap(options?: { probeOtherEndpoints?: boolean }): Promise<WorkingTokenReport> {
        this.bindClientProxy();
        let last: WorkingTokenReport | null = null;

        for (let attempt = 1; attempt <= this.maxBootstrapAttempts; attempt++) {
            this.log(
                `Token bootstrap ${attempt}/${this.maxBootstrapAttempts} (session=${this.stickySessionId})`,
            );
            last = await this.harvestAndValidate();
            if (last.ok && last.chromiumHttpWorks) {
                this.log(
                    `✓ Chromium-HTTP works with tokens: ${last.tokensThatWorked.join(' | ')}`,
                );
                this.log(
                    `  msToken=${last.tokens.msToken ? `len=${last.tokens.msTokenLen}` : '(none)'} ` +
                        `gnarly=${last.tokens.xGnarly ? `len=${last.tokens.xGnarlyLen}` : '(none)'} ` +
                        `nodeHttp=${last.nodeHttpWorks} chromiumHttp=${last.chromiumHttpWorks}`,
                );
                if (options?.probeOtherEndpoints !== false) {
                    last.endpointProbes = await this.probeSignedEndpoints();
                    this.lastReport = last;
                    this.persistDebug(last);
                }
                return last;
            }
            this.log(`Bootstrap ${attempt} failed (${last.failReason ?? last.mode}) — new IP`);
            await this.chromium?.close();
            this.chromium = null;
            this.rotateIp();
            this.bindClientProxy();
        }

        this.lastReport =
            last ??
            ({
                ok: false,
                mode: 'failed',
                itemCount: 0,
                validatedEndpoint: SEARCH_ITEM_FULL_PATH,
                tokens: emptyPresence(),
                tokensThatWorked: [],
                stickySessionId: this.stickySessionId,
                harvestMs: 0,
                validateMs: 0,
                sampleVideoIds: [],
                failReason: 'all_bootstrap_attempts_failed',
                nodeHttpWorks: false,
                chromiumHttpWorks: false,
            } satisfies WorkingTokenReport);
        this.persistDebug(this.lastReport);
        return this.lastReport;
    }

    async refreshOnFailure(reason: string): Promise<WorkingTokenReport> {
        this.refreshCount += 1;
        this.log(`Token refresh #${this.refreshCount}: ${reason} — new IP + Chromium re-harvest`);
        await this.chromium?.close();
        this.chromium = null;
        this.rotateIp();
        this.bindClientProxy();
        const report = await this.harvestAndValidate();
        this.persistDebug(report);
        if (report.ok) {
            this.log(`Token refresh OK — ${report.tokensThatWorked.join(' | ')}`);
        } else {
            this.log(`Token refresh failed: ${report.failReason ?? report.mode}`);
        }
        return report;
    }

    async withTokenRetry<T>(
        label: string,
        fn: () => Promise<T>,
        isDead: (result: T) => boolean,
    ): Promise<T> {
        let result = await fn();
        if (!isDead(result)) return result;
        // Only rotate IP if Chromium session is actually dead — empty results may be a bad tag
        if (this.chromium?.isOpen()) {
            this.log(`Empty result for ${label} (session still open — not rotating IP)`);
            return result;
        }
        this.log(`Signed channel dead for ${label}`);
        const refreshed = await this.refreshOnFailure(`${label}_empty`);
        if (!refreshed.ok) return result;
        result = await fn();
        return result;
    }

    /** Ensure Chromium is up without full re-harvest when possible. */
    async ensureChromium(): Promise<boolean> {
        if (this.chromium?.isOpen()) return true;
        this.log('Chromium not open — starting session (no full probe)');
        this.bindClientProxy();
        this.chromium = new ChromiumSignedSession({
            proxyConfig: this.proxyConfig,
            stickySessionId: this.stickySessionId,
            log: this.log,
        });
        try {
            await this.chromium.start(this.stickySessionId);
            return this.chromium.isOpen();
        } catch (err) {
            this.log(
                `Chromium start failed: ${err instanceof Error ? err.message : String(err)}`,
            );
            return false;
        }
    }

    /**
     * Serialize browser-page work so parallel feature workers can share one session safely.
     */
    private chromiumQueue: Promise<unknown> = Promise.resolve();

    private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
        const run = this.chromiumQueue.then(fn, fn);
        this.chromiumQueue = run.then(
            () => undefined,
            () => undefined,
        );
        return run;
    }

    /**
     * Keyword search via live Chromium XHR (tag/challenge item_list).
     * @param preferredTags suggestion-ranked hashtags for multi-word quality
     */
    async searchVideos(
        keyword: string,
        limit: number,
        options: { preferredTags?: string[]; tryClassicSearch?: boolean } = {},
    ): Promise<{ videos: TikTokVideo[]; strategy: string }> {
        return this.runExclusive(async () => {
            if (!(await this.ensureChromium())) {
                await this.refreshOnFailure('chromium_not_open');
            }
            if (!this.chromium?.isOpen()) return { videos: [], strategy: 'none' };

            const run = async () => {
                const { videos, capturedUrls, tokenMeta, strategy } =
                    await this.chromium!.searchVideosViaXhr(keyword, limit, {
                        preferredTags: options.preferredTags,
                        tryClassicSearch: options.tryClassicSearch,
                    });
                if (capturedUrls[0]) {
                    this.lastSignedUrl = capturedUrls[0];
                    this.noteTokensFromUrl(capturedUrls[0]);
                }
                if (Object.keys(tokenMeta).length) {
                    this.log(
                        `Search XHR tokens (${strategy}): msToken=${redactToken(tokenMeta.msToken)} ` +
                            `gnarly=${redactToken(tokenMeta['X-Gnarly'])} device=${tokenMeta.device_id ?? '(none)'}`,
                    );
                } else if (strategy !== 'none') {
                    this.log(`Search strategy=${strategy} videos=${videos.length}`);
                }
                if (videos.length) this.lastVideos = videos;
                return { videos, strategy };
            };

            const first = await run();
            if (first.videos.length || this.chromium?.isOpen()) return first;
            await this.refreshOnFailure(`search:${keyword}_empty`);
            if (!this.chromium?.isOpen()) return first;
            return run();
        });
    }

    async userVideos(username: string, limit: number): Promise<TikTokVideo[]> {
        return this.runExclusive(async () => {
            if (!(await this.ensureChromium())) return [];
            const { videos } = await this.chromium!.userVideosViaXhr(username, limit);
            return videos;
        });
    }

    /** Discover creator usernames by keyword (Chromium search/user). */
    async searchUsers(keyword: string, limit: number): Promise<string[]> {
        return this.runExclusive(async () => {
            if (!(await this.ensureChromium())) return [];
            const { usernames } = await this.chromium!.searchUsersViaXhr(keyword, limit);
            return usernames;
        });
    }

    async comments(
        videoUrl: string,
        videoId: string,
        limit: number,
    ): Promise<Array<Record<string, unknown>>> {
        return this.runExclusive(async () => {
            if (!(await this.ensureChromium())) return [];
            const { comments } = await this.chromium!.commentsViaXhr(videoUrl, videoId, limit);
            return comments;
        });
    }

    /** Related videos for a video URL via live XHR capture. */
    async relatedVideos(videoUrl: string, limit: number): Promise<TikTokVideo[]> {
        return this.runExclusive(async () => {
            if (!(await this.ensureChromium())) return [];
            try {
                const { videos, requestUrl, tokenMeta } = await this.chromium!.harvestRelated(
                    videoUrl,
                    limit,
                );
                if (requestUrl) {
                    this.lastSignedUrl = requestUrl;
                    this.noteTokensFromUrl(requestUrl);
                }
                if (tokenMeta.msToken || tokenMeta['X-Gnarly']) {
                    this.log(
                        `Related tokens: msToken=${redactToken(tokenMeta.msToken)} gnarly=${redactToken(tokenMeta['X-Gnarly'])}`,
                    );
                }
                return videos;
            } catch (err) {
                this.log(
                    `Related harvest failed: ${err instanceof Error ? err.message : String(err)}`,
                );
                return [];
            }
        });
    }

    private noteTokensFromUrl(url: string): void {
        try {
            const u = new URL(url);
            const ms = u.searchParams.get('msToken');
            const g = u.searchParams.get('X-Gnarly');
            const d = u.searchParams.get('device_id');
            this.log(
                `Live XHR tokens: msToken=${redactToken(ms)} gnarly=${redactToken(g)} device_id=${d ?? '(none)'}`,
            );
            if (ms || g) {
                this.lastTokenPresence = {
                    msToken: Boolean(ms),
                    msTokenLen: ms?.length ?? 0,
                    xGnarly: Boolean(g),
                    xGnarlyLen: g?.length ?? 0,
                    xDynosaur: Boolean(u.searchParams.get('X-Dynosaur')),
                    deviceId: Boolean(d),
                    odinId: Boolean(u.searchParams.get('odinId')),
                    cookieCount: this.lastTokenPresence?.cookieCount ?? 0,
                    cookieNames: this.lastTokenPresence?.cookieNames ?? [],
                    apiPath: u.pathname,
                    payloads: 1,
                };
            }
        } catch {
            /* ignore */
        }
    }

    private async harvestAndValidate(): Promise<WorkingTokenReport> {
        const harvestStart = Date.now();
        await this.chromium?.close();
        this.chromium = new ChromiumSignedSession({
            proxyConfig: this.proxyConfig,
            stickySessionId: this.stickySessionId,
            log: this.log,
        });
        await this.chromium.start(this.stickySessionId);

        // Lightweight bootstrap: one keyword tag page (proves channel works).
        // Skip seed-video related unless tag fails — faster startup.
        const searchKw = this.seedKeywords[0];
        this.log(`XHR harvest bootstrap: keyword tag "${searchKw}"`);
        let search = await this.chromium.searchVideosViaXhr(searchKw, 12);
        this.log(
            `Keyword harvest strategy=${search.strategy} videos=${search.videos.length}`,
        );

        let related = {
            videos: [] as TikTokVideo[],
            requestUrl: null as string | null,
            tokenMeta: {} as Record<string, string>,
            bodyJson: null as Record<string, unknown> | null,
        };
        if (!search.videos.length) {
            this.log('Tag bootstrap empty — trying seed video related XHR');
            related = await this.chromium.harvestRelated(this.seedVideoUrl, 16);
        }

        const videos = search.videos.length ? search.videos : related.videos;
        this.lastVideos = videos;
        this.lastSignedUrl = search.capturedUrls[0] || related.requestUrl;

        const tokenMeta = {
            ...related.tokenMeta,
            ...search.tokenMeta,
        };
        if (Object.keys(tokenMeta).length) {
            this.lastTokenPresence = {
                msToken: Boolean(tokenMeta.msToken),
                msTokenLen: tokenMeta.msToken?.length ?? 0,
                xGnarly: Boolean(tokenMeta['X-Gnarly']),
                xGnarlyLen: tokenMeta['X-Gnarly']?.length ?? 0,
                xDynosaur: Boolean(tokenMeta['X-Dynosaur']),
                deviceId: Boolean(tokenMeta.device_id),
                odinId: Boolean(tokenMeta.odinId),
                cookieCount: 0,
                cookieNames: [],
                apiPath: this.lastSignedUrl
                    ? new URL(this.lastSignedUrl).pathname
                    : null,
                payloads: (search.videos.length ? 1 : 0) + (related.videos.length ? 1 : 0),
            };
            this.log(
                `Captured live tokens: msToken=${redactToken(tokenMeta.msToken)} ` +
                    `gnarly=${redactToken(tokenMeta['X-Gnarly'])} ` +
                    `device=${tokenMeta.device_id ?? '(none)'} odin=${tokenMeta.odinId ?? '(none)'}`,
            );
        }

        if (this.lastSignedUrl) this.noteTokensFromUrl(this.lastSignedUrl);
        const presence = this.lastTokenPresence ?? emptyPresence();
        presence.payloads = (search.videos.length ? 1 : 0) + (related.videos.length ? 1 : 0);

        const harvestMs = Date.now() - harvestStart;
        this.log(
            `Harvest done in ${harvestMs}ms: searchVideos=${search.videos.length} relatedVideos=${related.videos.length} ` +
                `signedUrl=${this.lastSignedUrl ? 'yes' : 'no'} tokens=${tokensThatWorkedList(presence).join(',') || 'none'}`,
        );

        const validateStart = Date.now();
        // Live XHR body = success (one-shot). Replay tests are controls only.
        let nodeHttpWorks = false;
        let itemCount = videos.length;
        let sampleVideoIds = videos.slice(0, 5).map((v) => v.id);
        let validatedEndpoint =
            this.lastSignedUrl?.split('?')[0] ??
            (related.bodyJson ? RELATED_ITEM_LIST_PATH : SEARCH_ITEM_FULL_PATH);
        let failReason: string | undefined;

        if (related.bodyJson && payloadHasItems(related.bodyJson)) {
            // Proved: we captured itemList from live XHR (the only reliable path for item lists)
            itemCount = Math.max(itemCount, parseItemList(related.bodyJson, { limit: 20 }).length);
            sampleVideoIds = parseItemList(related.bodyJson, { limit: 5 }).map((v) => v.id);
            this.log(
                `✓ Live XHR capture OK: itemList present (related=${related.videos.length}, search=${search.videos.length})`,
            );
            this.log(
                `  Working tokens on that XHR: ${tokensThatWorkedList(presence).join(' | ') || '(none logged)'}`,
            );
        }

        // Control: prove one-shot (replay must fail)
        if (this.lastSignedUrl) {
            try {
                const replay = await this.chromium.fetchJson(this.lastSignedUrl);
                if (payloadHasItems(replay)) {
                    this.log('Note: Chromium exact URL replay worked (unusual)');
                } else {
                    this.log('Control: Chromium exact URL replay empty (one-shot Gnarly — expected)');
                }
            } catch {
                /* ignore */
            }
            try {
                const nodePayload = await this.client.getJsonExactUrl(this.lastSignedUrl, {
                    referer: `${TIKTOK_WEB_BASE}/`,
                });
                nodeHttpWorks = payloadHasItems(nodePayload);
                this.log(
                    nodeHttpWorks
                        ? 'Note: Node exact replay worked (unexpected)'
                        : 'Control: Node exact URL replay empty (TLS/one-shot — expected)',
                );
            } catch {
                this.log('Control: Node exact URL replay error');
            }
        }

        if (!related.videos.length && !search.videos.length) {
            failReason = 'no_itemList_in_live_xhr';
        }

        const validateMs = Date.now() - validateStart;
        const mode: WorkingTokenReport['mode'] =
            related.videos.length || search.videos.length
                ? 'xhr_body_only'
                : 'failed';

        // Session is "ok" if we can capture live itemList (channel works)
        const channelOk = related.videos.length > 0 || search.videos.length > 0;

        const report: WorkingTokenReport = {
            ok: channelOk,
            mode: channelOk ? (search.videos.length ? 'chromium_http' : 'xhr_body_only') : mode,
            itemCount,
            validatedEndpoint,
            tokens: presence,
            tokensThatWorked: channelOk
                ? tokensThatWorkedList(presence).concat(['via:live_xhr_capture'])
                : [],
            stickySessionId: this.stickySessionId,
            harvestMs,
            validateMs,
            sampleVideoIds,
            failReason,
            nodeHttpWorks,
            chromiumHttpWorks: channelOk,
        };
        this.lastReport = report;
        this.lastTokenPresence = presence;
        return report;
    }

    async probeSignedEndpoints(): Promise<EndpointProbeResult[]> {
        const results: EndpointProbeResult[] = [];
        if (!this.chromium?.isOpen() || !this.lastSignedUrl) {
            this.log('Endpoint probes skipped (no chromium session / signed URL)');
            return results;
        }

        // Probe 1: re-fetch last signed URL via Chromium
        try {
            const payload = await this.chromium.fetchJson(this.lastSignedUrl);
            const items = parseItemList(payload, { limit: 20 });
            results.push({
                name: 'chromium_refetch_signed_url',
                path: this.lastSignedUrl.split('?')[0] ?? '',
                ok: items.length > 0,
                statusHint: items.length ? `items=${items.length}` : 'empty',
                itemCount: items.length,
                keys: Object.keys(payload).slice(0, 8),
            });
        } catch (err) {
            results.push({
                name: 'chromium_refetch_signed_url',
                path: '',
                ok: false,
                statusHint: err instanceof Error ? err.message : String(err),
            });
        }

        // Probe 2–N: node signed rebuilds (document failure)
        const videoId =
            this.lastReport?.sampleVideoIds[0] ||
            this.lastVideos[0]?.id ||
            '7623409201200598294';
        const nodeProbes = [
            {
                name: 'node_related',
                path: RELATED_ITEM_LIST_PATH,
                params: this.client.baseParams({ itemID: videoId, count: 8, cursor: 0 }),
                referer: `${TIKTOK_WEB_BASE}/video/${videoId}`,
            },
            {
                name: 'node_comments',
                path: COMMENT_LIST_PATH,
                params: this.client.baseParams({ aweme_id: videoId, count: 10, cursor: 0 }),
                referer: `${TIKTOK_WEB_BASE}/video/${videoId}`,
            },
            {
                name: 'node_user_detail',
                path: USER_DETAIL_PATH,
                params: this.client.baseParams({ uniqueId: 'tiktok' }),
                referer: `${TIKTOK_WEB_BASE}/@tiktok`,
            },
            {
                name: 'node_challenge',
                path: CHALLENGE_DETAIL_PATH,
                params: this.client.baseParams({ challengeName: 'fyp', language: 'en' }),
                referer: `${TIKTOK_WEB_BASE}/tag/fyp`,
            },
        ];

        for (const p of nodeProbes) {
            try {
                const payload = await this.client.getJson(p.path, {
                    params: p.params,
                    referer: p.referer,
                    sign: true,
                    maxRetries: 1,
                });
                const keys = Object.keys(payload);
                const items = parseItemList(payload, { limit: 10 });
                results.push({
                    name: p.name,
                    path: p.path,
                    ok: keys.length > 0,
                    statusHint:
                        keys.length === 0
                            ? 'empty_body'
                            : `keys=${keys.slice(0, 6).join(',')} items=${items.length}`,
                    itemCount: items.length,
                    keys: keys.slice(0, 8),
                });
            } catch (err) {
                results.push({
                    name: p.name,
                    path: p.path,
                    ok: false,
                    statusHint: err instanceof Error ? err.message : String(err),
                });
            }
        }

        for (const r of results) {
            this.log(`  probe ${r.name}: ${r.ok ? 'OK' : 'fail'} — ${r.statusHint}`);
        }
        return results;
    }

    async dispose(): Promise<void> {
        await this.chromium?.close();
        this.chromium = null;
    }

    private persistDebug(report: WorkingTokenReport): void {
        if (!this.writeDebug) return;
        try {
            const outPath = resolve(PROJECT_ROOT, 'output', 'token_session_debug.json');
            mkdirSync(dirname(outPath), { recursive: true });
            writeFileSync(
                outPath,
                JSON.stringify(
                    {
                        savedAt: new Date().toISOString(),
                        region: this.region,
                        report,
                        lastSignedUrlPresent: Boolean(this.lastSignedUrl),
                        lastVideoCount: this.lastVideos.length,
                    },
                    null,
                    2,
                ),
                'utf-8',
            );
            this.log('Token debug → output/token_session_debug.json');
        } catch {
            /* ignore */
        }
    }
}

function emptyPresence(): TokenPresence {
    return {
        msToken: false,
        msTokenLen: 0,
        xGnarly: false,
        xGnarlyLen: 0,
        xDynosaur: false,
        deviceId: false,
        odinId: false,
        cookieCount: 0,
        cookieNames: [],
        apiPath: null,
        payloads: 0,
    };
}

/** Features that need a live Chromium session (item-list XHRs / user search). */
export function needsSignedSession(input: {
    enableVideos?: boolean;
    videoMode?: string;
    enableVideoKeyword?: boolean;
    enableVideoUrl?: boolean;
    enableVideoRelated?: boolean;
    enableVideoUser?: boolean;
    enableVideoSearch?: boolean;
    enableRelatedVideos?: boolean;
    enableComments?: boolean;
    enableHashtag?: boolean;
    enableTrends?: boolean;
    trendsMode?: string;
    hashtagFetchVideos?: boolean;
    enableUserVideos?: boolean;
    enableAccounts?: boolean;
    accountMode?: string;
    accountKeywords?: string[];
    accountFetchRecentVideos?: boolean;
    allowBrowserTokenHarvest?: boolean;
}): boolean {
    if (input.allowBrowserTokenHarvest === false) return false;
    // Maps-style video toggles (keyword / related / user grids need session)
    if (input.enableVideoKeyword || input.enableVideoSearch) return true;
    if (input.enableVideoRelated || input.enableRelatedVideos) return true;
    if (input.enableVideoUser || input.enableUserVideos) return true;
    // Legacy master toggle
    if (input.enableVideos) {
        const m = input.videoMode ?? 'keyword';
        if (m === 'keyword' || m === 'related' || m === 'user' || m === 'all') return true;
    }
    // Hashtag videos need Chromium; discover-only is pure HTTP
    if (input.enableTrends) {
        const m = input.trendsMode ?? 'discover';
        if ((m === 'hashtag' || m === 'all') && input.hashtagFetchVideos !== false) return true;
    }
    // Creators: keyword discovery needs /search/user XHR; recent grids need post/item_list
    if (input.enableAccounts) {
        if (input.accountFetchRecentVideos) return true;
        if (input.accountMode === 'keyword') return true;
        if (input.accountKeywords?.length) return true;
    }
    return Boolean(
        (input.enableHashtag && input.hashtagFetchVideos !== false) ||
            input.enableComments, // comments keyword search + list harvest use session
    );
}
