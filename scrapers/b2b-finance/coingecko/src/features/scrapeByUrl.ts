import type { ActorInput, RunContext } from '../types.js';
import type { CoinGeckoClient } from '../utils/coingeckoClient.js';
import { coinIdFromUrl, exchangeIdFromUrl } from '../utils/coingeckoClient.js';
import { mapCoinDetail, mapExchange, mapUrlScrape } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const COINGECKO_URL_RE = /coingecko\.com/i;

export async function runScrapeByUrl(
    input: ActorInput,
    client: CoinGeckoClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = (input.scrapeUrls ?? []).map((u) => u.trim()).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeSkip);
        return;
    }
    const vs = (input.vsCurrency ?? 'usd').toLowerCase();
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (url) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const coinId = coinIdFromUrl(url);
            if (coinId) {
                const detail = await client.getCoinDetail(coinId);
                if (!detail) {
                    ctx.log.warning(LogMessages.scrapeMissing(url));
                    return;
                }
                const full = mapCoinDetail(detail, vs);
                const record = mapUrlScrape('coin', url, detail);
                // Carry the richest market fields onto the URL row
                record.name = full.name;
                record.symbol = full.symbol;
                record.current_price = full.current_price;
                record.market_cap = full.market_cap;
                await ctx.pushData(record, `url:${url}`);
                return;
            }
            const exchangeId = exchangeIdFromUrl(url);
            if (exchangeId) {
                const detail = await client.getExchangeDetail(exchangeId);
                if (!detail) {
                    ctx.log.warning(LogMessages.scrapeMissing(url));
                    return;
                }
                const base = mapExchange({ ...detail, id: exchangeId }, 0);
                const record = mapUrlScrape('exchange', url, detail);
                record.name = base.exchange_name;
                record.trust_score = base.trust_score;
                await ctx.pushData(record, `url:${url}`);
                return;
            }
            ctx.log.warning(LogMessages.scrapeMissing(url));
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(url));
        }
    });

    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}

export function isCoinGeckoUrl(url: string): boolean {
    return COINGECKO_URL_RE.test(url);
}
