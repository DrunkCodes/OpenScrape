import type { NormalizedInput, RunContext } from '../types.js';
import type { BbbClient } from '../utils/bbbClient.js';
import type { BbbBrowser } from '../utils/bbbBrowser.js';
import { extractStateObject } from '../utils/bbbClient.js';
import { mapProfile, mapSearchResult } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { attachWebsiteEmails } from '../utils/enrich.js';

type PageKind = 'profile' | 'listing' | 'unknown';

function detectPageKind(url: string): PageKind {
    const u = url.toLowerCase();
    if (u.includes('/profile/')) return 'profile';
    if (u.includes('/search') || u.includes('/category/') || u.includes('/near-me/')) return 'listing';
    return 'unknown';
}

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: BbbClient,
    browser: BbbBrowser,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls.map((u) => u.trim()).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeSkip);
        return;
    }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl) => {
        if (!(await state.canContinue(maxItems))) return;
        const kind = detectPageKind(rawUrl);
        try {
            if (kind === 'profile' || kind === 'unknown') {
                const profile = await browser.getBusinessProfile(rawUrl);
                if (profile) {
                    const record = mapProfile(profile);
                    record.featureType = 'scrape_by_url';
                    if (!record.url) record.url = rawUrl;

                    const slot = await ctx.claim(`url:${rawUrl}`);
                    if (slot !== 'ok') return;

                    await attachWebsiteEmails([record], input.discoverWebsiteEmails, browser, ctx);
                    const ok = await ctx.write(record);
                    if (!ok) return;
                    return;
                }
                if (kind === 'profile') {
                    ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                    return;
                }
            }

            // Listing/search/category pages
            const fetched = await client.fetchUrl(rawUrl, 'https://www.bbb.org/');
            if (!fetched.ok) {
                ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
                return;
            }
            const state_ = extractStateObject(fetched.body);
            const searchResult = state_?.searchResult as Record<string, unknown> | undefined;
            const results = Array.isArray(searchResult?.results) ? (searchResult!.results as Record<string, unknown>[]) : [];
            if (!results.length) {
                ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                return;
            }

            const parsed = safeParseUrl(rawUrl);
            const keyword = parsed?.searchParams.get('find_text') ?? '';
            const location = parsed?.searchParams.get('find_loc') ?? '';
            let position = 0;
            for (const item of results) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const rec = mapSearchResult(item, position, {
                    keyword,
                    location,
                    taskIndex: 0,
                    taskLabel: `${keyword} | ${location}`,
                });
                rec.featureType = 'scrape_by_url';

                const slot = await ctx.claim(`url:${rawUrl}:${rec.businessId ?? position}`);
                if (slot === 'stop') return;
                if (slot === 'skip') continue;

                const ok = await ctx.write(rec);
                if (!ok) return;
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
        }
    });
    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}

function safeParseUrl(raw: string): URL | null {
    try {
        return new URL(raw);
    } catch {
        return null;
    }
}
