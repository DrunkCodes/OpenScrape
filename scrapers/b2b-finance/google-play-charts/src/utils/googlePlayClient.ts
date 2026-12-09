/**
 * Google Play collection core — lightweight document extraction with session
 * reuse, rotating connections, and retries. Never logs raw errors: callers
 * present sanitized, user-facing messages only.
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';
import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';

const BASE = 'https://play.google.com';

/** Feed identifier serving ranked chart payloads. */
const CHART_FEED_ID = 'vyAe2';

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

export class GooglePlayError extends Error {
    statusCode?: number;
    constructor(message: string, statusCode?: number) {
        super(message);
        this.name = 'GooglePlayError';
        this.statusCode = statusCode;
    }
}

interface GooglePlayClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

export interface AppCard {
    appId: string;
    title: string | null;
    developer: string | null;
    iconUrl: string | null;
    rating: number | null;
    ratingsCountText: string | null;
    installsText: string | null;
    priceText: string | null;
    contentRating: string | null;
}

export interface ChartEntry {
    appId: string;
    title: string | null;
    developer: string | null;
    iconUrl: string | null;
    screenshotUrls: string[];
    rating: number | null;
    category: string | null;
    description: string | null;
    installsText: string | null;
    contentRating: string | null;
    priceText: string | null;
    isFree: boolean | null;
}

export interface FeaturedReview {
    reviewId: string | null;
    author: string | null;
    authorAvatarUrl: string | null;
    rating: number | null;
    reviewDate: string | null;
    text: string | null;
    helpfulCount: number | null;
}

export interface AppDetail {
    appId: string;
    url: string;
    title: string | null;
    developer: string | null;
    developerId: string | null;
    developerUrl: string | null;
    iconUrl: string | null;
    description: string | null;
    shortDescription: string | null;
    screenshotUrls: string[];
    videoUrl: string | null;
    rating: number | null;
    ratingsCount: number | null;
    reviewsCount: number | null;
    reviewsCountText: string | null;
    installsText: string | null;
    price: number | null;
    priceText: string | null;
    currency: string | null;
    category: string | null;
    contentRating: string | null;
    updatedOn: string | null;
    whatsNew: string | null;
    containsAds: boolean | null;
    inAppPurchases: string | null;
    editorsChoice: boolean | null;
    developerEmail: string | null;
    developerWebsite: string | null;
    privacyPolicyUrl: string | null;
    similarAppIds: string[];
    moreByDeveloperAppIds: string[];
    featuredReviews: FeaturedReview[];
    ldJson: Record<string, unknown> | null;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Compact counts ("34.3M", "10K") → absolute number. */
function parseCompactCountLocal(text: string): number | null {
    const m = text.replace(/,/g, '').trim().match(/^([\d.]+)\s*([KMB])?\+?$/i);
    if (!m) return null;
    const base = Number.parseFloat(m[1]);
    if (!Number.isFinite(base)) return null;
    const mult = m[2]?.toUpperCase() === 'B' ? 1_000_000_000 : m[2]?.toUpperCase() === 'M' ? 1_000_000 : m[2]?.toUpperCase() === 'K' ? 1_000 : 1;
    return Math.round(base * mult);
}

/** Structured-data numbers often arrive as strings — coerce safely. */
function parseLdNumber(v: unknown): number | null {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim()) {
        const n = Number.parseFloat(v.replace(/[^0-9.\-]/g, ''));
        return Number.isFinite(n) ? n : null;
    }
    return null;
}

export function extractAppId(href: string | undefined): string | null {
    if (!href) return null;
    const m = href.match(/[?&]id=([A-Za-z0-9._]+)/);
    return m ? m[1] : null;
}

export function appDetailsUrl(appId: string, hl: string, gl: string): string {
    return `${BASE}/store/apps/details?id=${encodeURIComponent(appId)}&hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}`;
}

/** Parse one storefront card (search / cluster / developer pages share the shape). */
export function parseAppCards(html: string): AppCard[] {
    const $ = cheerio.load(html);
    const cards: AppCard[] = [];
    const seen = new Set<string>();
    const anchorSel = 'a[href*="/store/apps/details?id="]';

    $(anchorSel).each((_, anchor) => {
        const href = $(anchor).attr('href') ?? '';
        const appId = extractAppId(href);
        if (!appId || seen.has(appId)) return;

        // Smallest ancestor holding exactly this anchor = the per-app row.
        // (List rows share one section, so closest('section') would merge them.)
        let card: cheerio.Cheerio<AnyNode> | null = null;
        let el = $(anchor).parent();
        for (let level = 0; level < 10 && el.length; level += 1) {
            const tag = (el.prop('tagName') ?? '').toLowerCase();
            if (tag === 'section' || tag === 'body' || tag === 'html') break;
            const count = el.find(anchorSel).length;
            if (count === 1 && el.text().trim().length > 0) {
                card = el;
                break;
            }
            el = el.parent();
        }
        if (!card?.length) {
            const section = $(anchor).closest('section');
            card = (section.length ? section : $(anchor).parent()) as cheerio.Cheerio<AnyNode>;
        }
        const cardEl: cheerio.Cheerio<AnyNode> = card as cheerio.Cheerio<AnyNode>;

        let title = $(anchor).attr('aria-label')?.trim() || null;
        const leafTexts = cardEl.find('*').filter((_, e) => $(e).children().length === 0).map((_, e) => $(e).text().trim()).get().filter((x) => x.length > 0 && !/^[\d.]+star$/.test(x));
        if (!title) {
            title = leafTexts[0] ?? null;
        }

        let developer: string | null = null;
        const devLink = cardEl.find('a[href*="/store/apps/developer"]').first();
        if (devLink.length) {
            developer = devLink.text().trim() || null;
        } else if (leafTexts.length > 1) {
            const candidate = leafTexts[1] ?? '';
            if (candidate && candidate !== title && candidate.length < 80 && !/install|\$/i.test(candidate)) developer = candidate;
        }

        const ratingLabel = cardEl.find('[aria-label^="Rated "]').first().attr('aria-label') ?? '';
        const ratingMatch = ratingLabel.match(/Rated ([\d.]+) stars?/);
        const rating = ratingMatch ? Number.parseFloat(ratingMatch[1]) : null;

        const cardText = cardEl.text();
        const reviewsMatch = cardText.match(/([\d.,]+\s*[KMB]?)\s*reviews?/i);
        const installsMatch = cardText.match(/([\d.,]+\s*[KMB]?\+?)\s*Downloads/i);
        const contentMatch = cardText.match(/(Everyone|Teen|Mature 17\+|Adults only 18\+)/);

        let priceText: string | null = null;
        cardEl.find('button').each((_, b) => {
            if (priceText) return;
            const label = ($(b).attr('aria-label')?.trim() || $(b).text().trim()).trim();
            if (label && (/^install/i.test(label) || /^\$/.test(label) || /free/i.test(label))) priceText = label;
        });

        let iconUrl: string | null = null;
        const img = cardEl.find('img').first();
        if (img.length) {
            iconUrl = img.attr('src') ?? img.attr('data-src') ?? null;
            const srcset = img.attr('srcset');
            if (srcset) {
                const first = srcset.split(',')[0]?.trim().split(' ')[0];
                if (first) iconUrl = first;
            }
        }

        seen.add(appId);
        cards.push({
            appId,
            title,
            developer,
            iconUrl,
            rating: rating != null && Number.isFinite(rating) ? rating : null,
            ratingsCountText: reviewsMatch ? reviewsMatch[1].trim() : null,
            installsText: installsMatch ? installsMatch[1].trim() : null,
            priceText,
            contentRating: contentMatch ? contentMatch[1] : null,
        });
    });

    return cards;
}

/** Collect app ids under a named details-page rail (Similar apps / More by …). */
function parseRailAppIds($: cheerio.CheerioAPI, headingMatch: (text: string) => boolean): string[] {
    const ids: string[] = [];
    $('h2').each((_, h) => {
        if (!headingMatch($(h).text())) return;
        let node = $(h).parent();
        for (let level = 0; level < 5 && node.length; level += 1) {
            const anchors = node.find('a[href*="/store/apps/details?id="]');
            if (anchors.length >= 2) {
                anchors.each((_, a) => {
                    const id = extractAppId($(a).attr('href'));
                    if (id && !ids.includes(id)) ids.push(id);
                });
                return;
            }
            node = node.parent();
        }
    });
    return ids;
}

function parseFeaturedReviews($: cheerio.CheerioAPI): FeaturedReview[] {
    const reviews: FeaturedReview[] = [];
    const seen = new Set<string>();
    $('[data-review-id]').each((_, block) => {
        const holder = $(block);
        const reviewId = holder.attr('data-review-id') ?? null;
        if (reviewId && seen.has(reviewId)) return;
        if (reviewId) seen.add(reviewId);

        const scope = holder.closest('div');
        const author = scope.find('.X5PpBb').first().text().trim()
            || holder.find('div').first().text().trim()
            || null;
        const avatar = holder.find('img').first().attr('src') ?? holder.find('img').first().attr('data-src') ?? null;
        const ratingLabel = scope.find('[aria-label^="Rated "]').first().attr('aria-label') ?? '';
        const ratingMatch = ratingLabel.match(/Rated ([\d.]+) stars?/);
        const fullText = scope.text();
        const dateMatch = fullText.match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}/);
        const helpfulMatch = fullText.match(/([\d,]+)\s+people found this review helpful/);
        let text: string | null = fullText
            .replace(author ?? '', '')
            .replace(dateMatch ? dateMatch[0] : '', '')
            .replace(/more_vert|Flag inappropriate|Did you find this helpful\?YesNo|[\d,]+\s+people found this review helpful/g, '')
            .replace(/Rated [\d.]+ stars? out of five stars/g, '')
            .trim();
        if (text && text.length < 12) text = null;

        reviews.push({
            reviewId,
            author: author || null,
            authorAvatarUrl: avatar,
            rating: ratingMatch ? Number.parseFloat(ratingMatch[1]) : null,
            reviewDate: dateMatch ? dateMatch[0] : null,
            text: text || null,
            helpfulCount: helpfulMatch ? Number.parseInt(helpfulMatch[1].replace(/,/g, ''), 10) : null,
        });
    });
    return reviews;
}

/** Parse a full app details document. */
export function parseAppDetails(html: string, url: string, appId: string): AppDetail | null {
    const $ = cheerio.load(html);
    const title = $('h1').first().text().trim() || null;
    if (!title) return null;

    let ldJson: Record<string, unknown> | null = null;
    $('script[type="application/ld+json"]').each((_, el) => {
        if (ldJson) return;
        try {
            const parsed = JSON.parse($(el).text()) as Record<string, unknown>;
            if (parsed['@type'] === 'SoftwareApplication') ldJson = parsed;
        } catch {
            /* skip */
        }
    });

    const ld: Record<string, unknown> = ldJson ?? {};
    const offersRaw = Array.isArray(ld.offers) ? (ld.offers[0] as Record<string, unknown> | undefined) : (ld.offers as Record<string, unknown> | undefined);
    const offers = offersRaw ?? {};
    const aggregate = (ld.aggregateRating ?? {}) as Record<string, unknown>;

    const devAnchor = $('a[href*="/store/apps/developer"]').first();
    const devHref = devAnchor.attr('href') ?? null;
    const devIdMatch = devHref?.match(/[?&]id=([^&]+)/);
    const developerUrl = devHref ? (devHref.startsWith('http') ? devHref : `${BASE}${devHref}`) : null;

    const ratingLabel = $('[aria-label*="stars out of five"]').first().attr('aria-label') ?? '';
    const ratingMatch = ratingLabel.match(/Rated ([\d.]+) stars?/);
    const rating = ratingMatch
        ? Number.parseFloat(ratingMatch[1])
        : parseLdNumber(aggregate.ratingValue);

    const bodyText = $('body').text();
    const reviewsHookRaw = bodyText.match(/([\d.,]+\s*[KMB]?)\s+reviews/i)?.[1]?.replace(/,/g, '').trim() ?? null;
    const reviewsHookCount = reviewsHookRaw ? parseCompactCountLocal(reviewsHookRaw) : null;
    const installsHook = bodyText.match(/([\d.,]+\s*[KMB]?\+)\s*Downloads/)?.[1] ?? null;
    const updatedHook = bodyText.match(/Updated on([A-Z][a-z]+\s+\d{1,2},\s+\d{4})/)?.[1] ?? null;
    const priceHook = bodyText.match(/(\$[\d.,]+(?:\s*-\s*\$[\d.,]+)?)\s*per item/)?.[1] ?? null;

    const description = $('[data-g-id="description"]').text().trim() || (typeof ld.description === 'string' ? ld.description : null) || null;

    let whatsNew: string | null = null;
    $('h2').each((_, h) => {
        if (whatsNew) return;
        const heading = $(h).text();
        if (/what('|’)?s new/i.test(heading)) {
            const section = $(h).closest('section');
            const text = (section.length ? section.text() : $(h).parent().text()).replace(heading, '').trim();
            if (text) whatsNew = text.slice(0, 4000);
        }
    });

    let videoUrl: string | null = null;
    const yt = $('a[href*="youtube.com/watch"]').first().attr('href');
    if (yt) videoUrl = yt.startsWith('http') ? yt : `${BASE}${yt}`;

    const screenshotUrls: string[] = [];
    $('img[srcset]').each((_, img) => {
        const srcset = $(img).attr('srcset') ?? '';
        const src = $(img).attr('src') ?? '';
        if (!src.includes('play-lh.googleusercontent.com')) return;
        const pick = srcset.split(',').map((s) => s.trim().split(' ')[0]).find((u) => u.includes('play-lh')) ?? src;
        if (pick && !screenshotUrls.includes(pick)) screenshotUrls.push(pick);
    });

    const mailto = $('a[href^="mailto:"]').first().attr('href') ?? null;
    let privacyPolicyUrl: string | null = null;
    let developerWebsite: string | null = null;
    $('a').each((_, a) => {
        const text = $(a).text().trim().toLowerCase();
        const href = $(a).attr('href') ?? '';
        if (!href || href.startsWith('/store') || href.startsWith('#')) return;
        if (text.includes('privacy policy') && !privacyPolicyUrl) {
            privacyPolicyUrl = href.startsWith('http') ? href : `${BASE}${href}`;
        }
    });
    const supportHeading = $('h2').filter((_, h) => $(h).text().toLowerCase().includes('app support')).first();
    if (supportHeading.length) {
        const section = supportHeading.closest('section');
        section.find('a[href^="http"]').each((_, a) => {
            const href = $(a).attr('href') ?? '';
            const text = $(a).text().trim().toLowerCase();
            if (!developerWebsite && href && !text.includes('privacy') && !href.includes('play.google.com') && !href.includes('support.google.com')) {
                developerWebsite = href;
            }
        });
    }

    const rawPriceValue = typeof offers.price === 'number'
        ? offers.price
        : typeof offers.price === 'string'
          ? Number.parseFloat(String(offers.price).replace(/[^0-9.]/g, ''))
          : null;
    // A zero list price means a free install, not a paid price point.
    const priceValue = rawPriceValue != null && rawPriceValue > 0 ? rawPriceValue : null;
    let installLabel: string | null = null;
    $('button').each((_, b) => {
        if (installLabel) return;
        const label = ($(b).attr('aria-label')?.trim() || $(b).text().trim()).trim();
        if (label && (/^install/i.test(label) || /^\$/.test(label) || /^free/i.test(label))) installLabel = label.replace(/\s+Buy$/i, '');
    });

    return {
        appId,
        url,
        title,
        developer: devAnchor.text().trim() || (ld.author && typeof ld.author === 'object' ? String((ld.author as Record<string, unknown>).name ?? '') || null : null),
        developerId: devIdMatch ? decodeURIComponent(devIdMatch[1].replace(/\+/g, ' ')) : null,
        developerUrl,
        iconUrl: typeof ld.image === 'string' ? ld.image : ($('h1').parent().find('img').first().attr('src') ?? null),
        description,
        shortDescription: description ? description.slice(0, 280) : null,
        screenshotUrls: screenshotUrls.slice(0, 12),
        videoUrl,
        rating: rating != null && Number.isFinite(rating) ? rating : null,
        ratingsCount: parseLdNumber(aggregate.ratingCount),
        reviewsCount: reviewsHookCount,
        reviewsCountText: reviewsHookRaw,
        installsText: installsHook,
        price: priceValue != null && Number.isFinite(priceValue) ? priceValue : null,
        priceText: installLabel ?? (priceValue != null ? `$${priceValue}` : null),
        currency: typeof offers.priceCurrency === 'string' ? offers.priceCurrency : null,
        category: typeof ld.applicationCategory === 'string' ? ld.applicationCategory : null,
        contentRating: typeof ld.contentRating === 'string' ? ld.contentRating : null,
        updatedOn: updatedHook,
        whatsNew,
        containsAds: bodyText.includes('Contains ads') ? true : null,
        inAppPurchases: bodyText.includes('In-app purchases') ? (priceHook ?? 'Yes') : null,
        editorsChoice: bodyText.includes("Editors' Choice") ? true : null,
        developerEmail: mailto ? mailto.replace(/^mailto:/, '') : null,
        developerWebsite,
        privacyPolicyUrl,
        similarAppIds: parseRailAppIds($, (text) => text.toLowerCase().includes('similar apps')),
        moreByDeveloperAppIds: parseRailAppIds($, (text) => text.toLowerCase().startsWith('more by')),
        featuredReviews: parseFeaturedReviews($),
        ldJson,
    };
}

/** Read a ranked-chart payload into app entries. */
export function parseChartPayload(text: string): ChartEntry[] {
    const entries: ChartEntry[] = [];
    let data: unknown;
    try {
        const outer = JSON.parse(text.slice(text.indexOf('[['))) as unknown[][];
        const inner = outer[0]?.[2];
        if (typeof inner !== 'string') return entries;
        data = JSON.parse(inner) as unknown;
    } catch {
        return entries;
    }
    const root = data as unknown[];
    const branch = (root[0] as unknown[])[1] as unknown[];
    const list = (((branch[0] as unknown[])[28] as unknown[])[0] as unknown[]) ?? [];
    for (const raw of list) {
        const e = (raw as unknown[])[0] as unknown[];
        if (!Array.isArray(e)) continue;
        const appId = typeof (e[0] as unknown[])?.[0] === 'string' ? ((e[0] as unknown[])[0] as string) : null;
        if (!appId) continue;
        const iconBlock = e[1] as unknown[] | null;
        const iconUrl = Array.isArray(iconBlock?.[3]) ? String((iconBlock?.[3] as unknown[])[2] ?? '') || null : null;
        const shots = Array.isArray(e[2]) ? (e[2] as unknown[]) : [];
        const screenshotUrls: string[] = [];
        for (const shot of shots) {
            const url = Array.isArray((shot as unknown[])[3]) ? String((((shot as unknown[])[3]) as unknown[])[2] ?? '') : '';
            if (url && !screenshotUrls.includes(url)) screenshotUrls.push(url);
        }
        const ratingPair = e[4] as unknown[] | null;
        const rating = typeof ratingPair?.[1] === 'number' ? (ratingPair[1] as number) : null;
        const offersText = JSON.stringify(e[8] ?? []);
        const priceMatch = offersText.match(/\$[\d.,]+/);
        const desc = e[13] as unknown[] | null;
        const content = e[24] as unknown[] | null;
        entries.push({
            appId,
            title: typeof e[3] === 'string' ? (e[3] as string) : null,
            developer: typeof e[14] === 'string' ? (e[14] as string) : null,
            iconUrl,
            screenshotUrls: screenshotUrls.slice(0, 8),
            rating: rating != null && Number.isFinite(rating) ? rating : null,
            category: typeof e[5] === 'string' ? (e[5] as string) : null,
            description: typeof desc?.[1] === 'string' ? (desc[1] as string) : null,
            installsText: typeof e[15] === 'string' ? (e[15] as string) : null,
            contentRating: typeof content?.[0] === 'string' ? (content[0] as string) : null,
            priceText: priceMatch ? priceMatch[0] : 'Install',
            isFree: priceMatch ? false : true,
        });
    }
    return entries;
}

export class GooglePlayClient {
    private getProxyUrl: () => Promise<string | undefined>;
    private log: (message: string) => void;
    private warmedUp = false;
    /** Pooled connections keyed by connection string — avoids a fresh
     * handshake per request while still rotating across the pool. */
    private agents = new Map<string, ProxyAgent>();

    constructor(opts: GooglePlayClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    private async getDispatcher(): Promise<ProxyAgent | undefined> {
        const proxyUrl = await this.getProxyUrl().catch(() => undefined);
        if (!proxyUrl) return undefined;
        const cached = this.agents.get(proxyUrl);
        if (cached) return cached;
        const agent = new ProxyAgent(proxyUrl);
        // Bound the pool: platform sessions mint fresh strings per call.
        if (this.agents.size >= 16) {
            const oldest = this.agents.keys().next();
            if (!oldest.done) {
                const evicted = this.agents.get(oldest.value);
                this.agents.delete(oldest.value);
                try {
                    await (evicted as unknown as { close?: () => Promise<void> }).close?.();
                } catch {
                    /* ignore */
                }
            }
        }
        this.agents.set(proxyUrl, agent);
        return agent;
    }

    private pickBrowser(): string {
        return BROWSERS[Math.floor(Math.random() * BROWSERS.length)];
    }

    async fetchHtml(url: string, referer?: string): Promise<{ status: number; body: string }> {
        let lastStatus = 0;
        for (let attempt = 0; attempt < 3; attempt += 1) {
            if (attempt > 0) {
                await sleep(700 * 2 ** (attempt - 1) + Math.floor(Math.random() * 400));
            }
            const dispatcher = await this.getDispatcher();
            try {
                const resp = await undiciFetch(url, {
                    headers: {
                        'User-Agent': this.pickBrowser(),
                        'Accept-Language': 'en-US,en;q=0.9',
                        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
                        'Accept-Encoding': 'gzip, deflate, br',
                        ...(referer ? { Referer: referer } : {}),
                    },
                    dispatcher,
                    redirect: 'follow',
                } as Parameters<typeof undiciFetch>[1]);
                const body = await resp.text();
                lastStatus = resp.status;
                if (resp.ok && body.length > 20_000) return { status: resp.status, body };
                if (resp.status === 404) return { status: resp.status, body };
            } catch {
                lastStatus = 0;
            }
        }
        throw new GooglePlayError('The request could not be completed. Try again or use a proxy.', lastStatus || undefined);
    }

    /** Warm up: establish a session before collecting. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log('Establishing a fresh session…');
        try {
            await this.fetchHtml(`${BASE}/store/apps?hl=en&gl=us`, BASE);
            this.log('Session ready');
        } catch {
            this.log('Session warm-up was inconclusive — proceeding anyway');
        }
        this.warmedUp = true;
    }

    /** Keyword search across apps. */
    async searchApps(query: string, hl: string, gl: string): Promise<AppCard[]> {
        const url = `${BASE}/store/search?q=${encodeURIComponent(query)}&c=apps&hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}`;
        const { body } = await this.fetchHtml(url, `${BASE}/store/apps?hl=${hl}&gl=${gl}`);
        return parseAppCards(body);
    }

    /** Ranked chart entries (Top free / Top paid / Top grossing) for a category. */
    async fetchChart(chartKey: string, category: string, count: number, hl: string, gl: string): Promise<ChartEntry[]> {
        const slug = category.trim().toUpperCase();
        if (!/^[A-Z_]+$/.test(slug)) throw new GooglePlayError('The link or app could not be processed.', 400);
        const want = Math.min(Math.max(count, 1), 200);
        let lastError = '';
        for (let attempt = 0; attempt < 3; attempt += 1) {
            if (attempt > 0) await sleep(700 * 2 ** (attempt - 1) + Math.floor(Math.random() * 400));
            const dispatcher = await this.getDispatcher();
            try {
                const inner = [[null, [[null, [null, want]], null, null, [113]], [2, chartKey, slug]]];
                const body = `f.req=${encodeURIComponent(JSON.stringify([[[CHART_FEED_ID, JSON.stringify(inner), null, 'generic']]]))}&hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}`;
                const resp = await undiciFetch(`${BASE}/_/PlayStoreUi/data/batchexecute?hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}`, {
                    method: 'POST',
                    headers: {
                        'User-Agent': this.pickBrowser(),
                        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
                    },
                    body,
                    dispatcher,
                } as Parameters<typeof undiciFetch>[1]);
                const text = await resp.text();
                if (!resp.ok || text.length < 500 || text.includes('PlayDataError')) {
                    lastError = `status ${resp.status}`;
                    continue;
                }
                const entries = parseChartPayload(text);
                if (entries.length) return entries.slice(0, want);
                lastError = 'empty chart';
            } catch {
                lastError = 'connection issue';
            }
        }
        throw new GooglePlayError(`The request could not be completed (${lastError}). Try again or use a proxy.`);
    }

    /** Full app record by package name. */
    async getAppDetails(appId: string, hl: string, gl: string): Promise<AppDetail | null> {
        const url = appDetailsUrl(appId, hl, gl);
        let body: string;
        try {
            ({ body } = await this.fetchHtml(url, `${BASE}/store/apps?hl=${hl}&gl=${gl}`));
        } catch {
            return null;
        }
        return parseAppDetails(body, url, appId);
    }

    /** Developer page inventory by developer name or id slug. */
    async getDeveloperApps(developerQuery: string, hl: string, gl: string): Promise<{ developerName: string | null; cards: AppCard[] }> {
        let path = developerQuery.trim();
        let url: string;
        if (/^https?:\/\//i.test(path)) {
            url = path;
            if (!url.includes('hl=')) url += (url.includes('?') ? '&' : '?') + `hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}`;
        } else {
            const id = path.replace(/^id=/, '');
            url = `${BASE}/store/apps/developer?id=${encodeURIComponent(id)}&hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}`;
        }
        const { status, body } = await this.fetchHtml(url, `${BASE}/store/apps?hl=${hl}&gl=${gl}`);
        if (status === 404) throw new GooglePlayError('The requested item could not be found.', 404);
        const $ = cheerio.load(body);
        const developerName = $('h1').first().text().trim() || path;
        return { developerName, cards: parseAppCards(body) };
    }
}
