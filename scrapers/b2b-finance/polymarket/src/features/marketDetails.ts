import type { ActorInput, RunContext } from '../types.js';
import type { PolymarketClient } from '../utils/polymarketClient.js';
import { mapMarketDetails } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

function slugFromUrl(url: string): string | null {
    const m = url.match(/polymarket\.com\/(?:event|market)\/([A-Za-z0-9\-_]+)/i);
    return m ? m[1] : null;
}

export async function runMarketDetails(
    input: ActorInput,
    client: PolymarketClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const slugs = [...(input.marketSlugs ?? [])];
    const cids = [...(input.conditionIds ?? [])];
    for (const u of input.marketUrls ?? []) {
        const sl = slugFromUrl(u);
        if (sl && !slugs.includes(sl)) slugs.push(sl);
    }
    const targets = [
        ...cids.map((c) => ({ kind: 'condition' as const, value: c })),
        ...slugs.map((s) => ({ kind: 'slug' as const, value: s })),
    ];
    if (!targets.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }
    ctx.log.info(LogMessages.detailsStart(targets.length));

    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (t) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            if (t.kind === 'condition') {
                const m = await client.getMarketByConditionId(t.value);
                if (!m) {
                    ctx.log.warning(LogMessages.detailsMissing(t.value));
                    return;
                }
                const flat = client.flattenMarket(m, null);
                let orderBook: Record<string, unknown> | null = null;
                if (input.includeOrderBook) {
                    const tidsRaw = m.clobTokenIds;
                    const ids: string[] = Array.isArray(tidsRaw)
                        ? tidsRaw.map(String)
                        : typeof tidsRaw === 'string'
                          ? (() => {
                                try {
                                    const p: unknown = JSON.parse(tidsRaw);
                                    return Array.isArray(p) ? p.map(String) : [];
                                } catch {
                                    return [];
                                }
                            })()
                          : [];
                    orderBook = await client.getOrderBookSnapshot(ids);
                }
                const slug = typeof m.slug === 'string' ? m.slug : null;
                const url = slug ? `https://polymarket.com/market/${slug}` : 'https://polymarket.com/';
                const ok = await ctx.pushData(mapMarketDetails(flat, null, orderBook, url), `details:${t.value}`);
                if (!ok) return;
                return;
            }
            // slug: try market slug first, then event slug (emits one row per market)
            const m = await client.getMarketBySlug(t.value);
            if (m) {
                const flat = client.flattenMarket(m, null);
                const slug = typeof m.slug === 'string' ? m.slug : t.value;
                const url = `https://polymarket.com/market/${slug}`;
                const ok = await ctx.pushData(
                    mapMarketDetails(flat, null, null, url),
                    `details:${t.value}`,
                );
                if (!ok) return;
                return;
            }
            const ev = await client.getEventBySlug(t.value);
            if (!ev || typeof ev !== 'object') {
                ctx.log.warning(LogMessages.detailsMissing(t.value));
                return;
            }
            const markets = Array.isArray((ev as Record<string, unknown>).markets)
                ? ((ev as Record<string, unknown>).markets as Record<string, unknown>[])
                : [];
            if (!markets.length) {
                ctx.log.warning(LogMessages.detailsMissing(t.value));
                return;
            }
            for (const mk of markets) {
                if (!(await state.canContinue(maxItems))) return;
                const flat = client.flattenEventMarket(ev as Record<string, unknown>, mk);
                const slug = typeof mk.slug === 'string' ? mk.slug : t.value;
                const url = `https://polymarket.com/market/${slug}`;
                const ok = await ctx.pushData(
                    mapMarketDetails(flat, ev as Record<string, unknown>, null, url),
                    `details:${String(mk.conditionId ?? mk.id ?? slug)}`,
                );
                if (!ok) return;
            }
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(t.value));
        }
    });
    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
