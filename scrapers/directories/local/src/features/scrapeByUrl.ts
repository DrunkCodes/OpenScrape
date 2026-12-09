import type { ActorInput, RunContext } from '../types.js';
import type { LocalClient } from '../utils/localClient.js';
import { categoryFromUrl, parsePageDetail, parseSearchHits, parseTopPicks } from '../utils/localClient.js';
import { mapPageDetail, mapSearchHit, mapTopPick, mapUrlScrape } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const LOCAL_URL_RE = /local\.com/i;

export async function runScrapeByUrl(
    input: ActorInput, client: LocalClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const urls = (input.scrapeUrls ?? []).map((u) => u.trim()).filter(Boolean);
    if (!urls.length) { ctx.log.warning(LogMessages.scrapeSkip); return; }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    let saved = 0;
    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const { kind, html } = await client.fetchPageKind(rawUrl);
            if (!html) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }

            if (kind === 'search') {
                const hits = parseSearchHits(html);
                if (!hits.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                let position = 0;
                for (const hit of hits) {
                    if (!(await state.canContinue(maxItems))) return;
                    position += 1;
                    const rec = mapSearchHit(hit, '', position);
                    const ok = await ctx.pushData(
                        { ...rec, featureType: 'scrape_by_url', pageType: 'search', data: {} } as never,
                        `url:${rawUrl}:${rec.page_url}`,
                    );
                    if (!ok) return;
                    saved += 1;
                }
                return;
            }

            if (kind === 'category') {
                const picks = parseTopPicks(html);
                if (!picks.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const category = categoryFromUrl(rawUrl.split('#')[0].split('?')[0]);
                let position = 0;
                for (const pick of picks) {
                    if (!(await state.canContinue(maxItems))) return;
                    position += 1;
                    const rec = mapTopPick(pick, category, rawUrl.split('#')[0].split('?')[0], position);
                    const ok = await ctx.pushData(
                        { ...rec, featureType: 'scrape_by_url', pageType: 'category', data: {} } as never,
                        `url:${rawUrl}:${pick.product_name ?? position}`,
                    );
                    if (!ok) return;
                    saved += 1;
                }
                return;
            }

            if (kind === 'review' || kind === 'guide') {
                const detail = parsePageDetail(html, rawUrl);
                if (!detail) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const ok = await ctx.pushData(mapUrlScrape(detail, kind), `url:${rawUrl}`);
                if (ok) saved += 1;
                // Cheap bonus: surface the section outline as review rows when present
                let position = 0;
                for (const section of detail.sections.slice(0, 5)) {
                    if (!(await state.canContinue(maxItems))) return;
                    position += 1;
                    const review = mapPageDetail({ ...detail, title: section, excerpt: null, content_snippet: null });
                    const okSection = await ctx.pushData(
                        { ...review, featureType: 'scrape_by_url', pageType: `${kind}_section`, data: {} } as never,
                        `url:${rawUrl}:section:${position}`,
                    );
                    if (!okSection) return;
                    saved += 1;
                }
                return;
            }

            ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
        }
    });
    void LOCAL_URL_RE;
    ctx.log.info(LogMessages.scrapeDone(saved));
}
