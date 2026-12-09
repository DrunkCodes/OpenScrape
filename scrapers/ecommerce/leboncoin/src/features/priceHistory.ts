import type { ActorInput, RunContext, PriceChangedRecord } from '../types.js';
import type { LeboncoinClient } from '../utils/leboncoinClient.js';
import { mapPriceChanged } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

interface WatchEntry {
    adId: string;
    lastPrice: number | null;
}

function parseEntries(input: ActorInput): WatchEntry[] {
    const out: WatchEntry[] = [];
    const seen = new Set<string>();

    for (const raw of input.watchlist ?? []) {
        const adId = typeof raw === 'object' && raw !== null ? String((raw as { adId?: unknown }).adId ?? '').trim() : '';
        if (!/^\d{6,12}$/.test(adId) || seen.has(adId)) continue;
        seen.add(adId);
        const lastRaw = (raw as { lastPrice?: unknown }).lastPrice;
        const lastPrice = typeof lastRaw === 'number' && Number.isFinite(lastRaw)
            ? lastRaw
            : typeof lastRaw === 'string' && lastRaw.trim() && Number.isFinite(Number(lastRaw))
              ? Number(lastRaw)
              : null;
        out.push({ adId, lastPrice });
    }
    for (const id of input.watchlistIds ?? []) {
        const adId = String(id).trim();
        if (/^\d{6,12}$/.test(adId) && !seen.has(adId)) {
            seen.add(adId);
            out.push({ adId, lastPrice: null });
        }
    }
    return out;
}

/**
 * Price History: recheck a saved watchlist of ads and emit one price_changed
 * row per ad — price drops, raises, or delisted flags. Rows stream as soon
 * as each ad is rechecked, so alerts fire in real time.
 */
export async function runPriceHistory(
    input: ActorInput, client: LeboncoinClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const entries = parseEntries(input);
    if (!entries.length) { ctx.log.warning(LogMessages.priceHistorySkip); return; }

    const withBaseline = entries.filter((e) => e.lastPrice != null).length;
    ctx.log.info(LogMessages.priceHistoryStart(entries.length, withBaseline));

    await mapWithConcurrency(entries, DETAIL_CONCURRENCY, async (entry, index) => {
        if (!(await state.canContinue(maxItems))) return;
        if (index > 0) await jitterPause(150, 350);
        try {
            // Card lookup resolves the live ad URL; the ad page carries the
            // full record. A miss on both means the ad is delisted.
            const card = await client.findAdCard(entry.adId);
            let detail: Record<string, unknown> | null = null;
            if (card) {
                const res = await client.getAdDetail(card.url);
                detail = res;
            }
            const delisted = !card && !detail;

            if (card || detail) {
                ctx.log.info(LogMessages.priceHistoryChecked(entry.adId));
            } else {
                ctx.log.info(LogMessages.priceHistoryDelisted(entry.adId));
            }

            const record: PriceChangedRecord = mapPriceChanged({
                adId: entry.adId,
                adUrl: detail ? (typeof (detail as Record<string, unknown>).url === 'string' ? (detail as Record<string, unknown>).url as string : null) : null,
                detail,
                cardUrl: card?.url ?? null,
                cardTitle: card?.subject ?? null,
                cardPrice: card?.price ?? null,
                previousPrice: entry.lastPrice,
                delisted,
            });

            const ok = await ctx.pushData(record, `price:${entry.adId}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.priceHistoryFailed(entry.adId));
        }
    });
    ctx.log.info(LogMessages.priceHistoryDone(await state.getTotalPushed()));
}
