import type { ActorInput, RunContext } from '../types.js';
import type { GooglePlayClient } from '../utils/googlePlayClient.js';
import { extractAppId, parseAppCards } from '../utils/googlePlayClient.js';
import { mapUrlScrape, mapUrlCard } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const PLAY_URL_RE = /play\.google\.com\/store/i;

type PageKind = 'details' | 'developer' | 'search' | 'collection' | 'category' | 'unknown';

function detectPageKind(url: string): PageKind {
    const u = url.toLowerCase();
    if (u.includes('/store/apps/details')) return 'details';
    if (u.includes('/store/apps/developer')) return 'developer';
    if (u.includes('/store/search')) return 'search';
    if (u.includes('/collection/cluster')) return 'collection';
    if (u.includes('/store/apps/category') || u === 'https://play.google.com/store/apps') return 'category';
    return 'unknown';
}

export async function runScrapeByUrl(
    input: ActorInput, client: GooglePlayClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const hl = (input.language ?? 'en').trim() || 'en';
    const gl = (input.country ?? 'US').trim().toUpperCase() || 'US';
    const urls = input.scrapeUrls ?? [];
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeSkip);
        return;
    }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl) => {
        if (!(await state.canContinue(maxItems))) return;
        const url = rawUrl.trim();
        if (!PLAY_URL_RE.test(url)) {
            ctx.log.warning(`Invalid Google Play URL: ${url}`);
            return;
        }
        const kind = detectPageKind(url);
        try {
            if (kind === 'details') {
                const appId = extractAppId(url);
                if (!appId) {
                    ctx.log.warning(LogMessages.scrapeMissing(url));
                    return;
                }
                const detail = await client.getAppDetails(appId, hl, gl);
                if (!detail) {
                    ctx.log.warning(LogMessages.scrapeMissing(url));
                    return;
                }
                const ok = await ctx.pushData(mapUrlScrape(detail, url, 'details'), `url:${url}`);
                if (!ok) return;
                return;
            }

            if (kind === 'developer') {
                const devMatch = url.match(/[?&]id=([^&]+)/);
                const query = devMatch ? decodeURIComponent(devMatch[1].replace(/\+/g, ' ')) : url;
                const { cards } = await client.getDeveloperApps(query, hl, gl);
                if (!cards.length) {
                    ctx.log.warning(LogMessages.scrapeMissing(url));
                    return;
                }
                let position = 0;
                for (const card of cards) {
                    if (!(await state.canContinue(maxItems))) return;
                    position += 1;
                    const ok = await ctx.pushData(mapUrlCard(card, url, 'developer'), `url:${url}:${card.appId ?? position}`);
                    if (!ok) return;
                }
                return;
            }

            // search / collection / category / unknown → card extraction
            let body: string;
            try {
                ({ body } = await client.fetchHtml(url));
            } catch {
                ctx.log.warning(LogMessages.scrapeFailed(url));
                return;
            }
            const cards = parseAppCards(body);
            if (!cards.length) {
                const appId = extractAppId(url);
                if (appId) {
                    const detail = await client.getAppDetails(appId, hl, gl);
                    if (detail) {
                        const ok = await ctx.pushData(mapUrlScrape(detail, url, 'details'), `url:${url}`);
                        if (!ok) return;
                        return;
                    }
                }
                ctx.log.warning(LogMessages.scrapeMissing(url));
                return;
            }
            let position = 0;
            for (const card of cards) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const ok = await ctx.pushData(mapUrlCard(card, url, kind === 'unknown' ? 'listing' : kind), `url:${url}:${card.appId ?? position}`);
                if (!ok) return;
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(url));
        }
    });
    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}
