import type { ActorInput, RunContext, UrlScrapeRecord } from '../types.js';
import type { PolymarketClient } from '../utils/polymarketClient.js';
import { mapMarketDetails, mapTraderProfile } from '../utils/mapping.js';
import { nowIso } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

type PageKind = 'event' | 'market' | 'profile' | 'unknown';

function detectPageKind(url: string): PageKind {
    const u = url.toLowerCase();
    if (u.includes('/profile/') || u.includes('/wallet/')) return 'profile';
    if (u.includes('/event/')) return 'event';
    if (u.includes('/market/')) return 'market';
    return 'unknown';
}

function slugFromUrl(url: string): string | null {
    const m = url.match(/polymarket\.com\/(?:event|market)\/([A-Za-z0-9\-_]+)/i);
    return m ? m[1] : null;
}

function walletFromUrl(url: string): string | null {
    const m = url.match(/0x[a-fA-F0-9]{40}/);
    return m ? m[0] : null;
}

function toUrlRecord(
    rawUrl: string,
    pageType: string,
    fields: Partial<UrlScrapeRecord>,
): UrlScrapeRecord {
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url: rawUrl,
        pageType,
        question: fields.question ?? null,
        condition_id: fields.condition_id ?? null,
        slug: fields.slug ?? null,
        last_trade_price: fields.last_trade_price ?? null,
        volume: fields.volume ?? null,
        wallet: fields.wallet ?? null,
        data: fields.data ?? {},
    };
}

export async function runScrapeByUrl(
    input: ActorInput,
    client: PolymarketClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls ?? [];
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeSkip);
        return;
    }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl) => {
        if (!(await state.canContinue(maxItems))) return;
        const kind = detectPageKind(rawUrl);
        try {
            if (kind === 'profile') {
                const wallet = walletFromUrl(rawUrl);
                if (!wallet) {
                    ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                    return;
                }
                const data = await client.getWalletProfile(wallet);
                if (!data) {
                    ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                    return;
                }
                const prof = mapTraderProfile(data, wallet);
                const ok = await ctx.pushData(
                    toUrlRecord(rawUrl, 'profile', { wallet: prof.wallet, data: {} }),
                    `url:${rawUrl}`,
                );
                if (!ok) return;
                return;
            }

            const slug = slugFromUrl(rawUrl);
            if (!slug) {
                ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                return;
            }

            if (kind === 'market') {
                const m = (await client.getMarketBySlug(slug)) ?? (await client.getMarketByConditionId(slug));
                if (m) {
                    const flat = client.flattenMarket(m, null);
                    const rec = mapMarketDetails(flat, null, null, rawUrl);
                    const ok = await ctx.pushData(
                        toUrlRecord(rawUrl, 'market', {
                            question: rec.question,
                            condition_id: rec.condition_id,
                            slug: rec.slug,
                            last_trade_price: rec.last_trade_price,
                            volume: rec.volume,
                            data: {},
                        }),
                        `url:${rawUrl}`,
                    );
                    if (!ok) return;
                    return;
                }
            }

            // event (or market slug that is really an event): emit one row per market
            const ev = await client.getEventBySlug(slug);
            if (ev && typeof ev === 'object') {
                const markets = Array.isArray((ev as Record<string, unknown>).markets)
                    ? ((ev as Record<string, unknown>).markets as Record<string, unknown>[])
                    : [];
                if (!markets.length) {
                    ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                    return;
                }
                for (const mk of markets) {
                    if (!(await state.canContinue(maxItems))) return;
                    const flat = client.flattenEventMarket(ev as Record<string, unknown>, mk);
                    const rec = mapMarketDetails(flat, ev as Record<string, unknown>, null, rawUrl);
                    const ok = await ctx.pushData(
                        toUrlRecord(rawUrl, 'event', {
                            question: rec.question,
                            condition_id: rec.condition_id,
                            slug: rec.slug,
                            last_trade_price: rec.last_trade_price,
                            volume: rec.volume,
                            data: {},
                        }),
                        `url:${rawUrl}:${String(mk.conditionId ?? mk.id ?? slug)}`,
                    );
                    if (!ok) return;
                }
                return;
            }

            const mByCid = await client.getMarketByConditionId(slug);
            if (mByCid) {
                const flat = client.flattenMarket(mByCid, null);
                const rec = mapMarketDetails(flat, null, null, rawUrl);
                const ok = await ctx.pushData(
                    toUrlRecord(rawUrl, 'market', {
                        question: rec.question,
                        condition_id: rec.condition_id,
                        slug: rec.slug,
                        last_trade_price: rec.last_trade_price,
                        volume: rec.volume,
                        data: {},
                    }),
                    `url:${rawUrl}`,
                );
                if (!ok) return;
                return;
            }

            ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
        }
    });
    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}
