import type { ActorInput, RunContext } from '../types.js';
import type { WallapopClient } from '../utils/wallapopClient.js';
import { mapListingDetail, s } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

/** Wallapop item slugs end with a numeric id; raw platform ids are ~12 chars. */
function extractSlugOrId(target: string): { slug: string | null; id: string | null } {
    const cleaned = target.trim();
    const slugMatch = cleaned.match(/\/item\/([a-z0-9-]+-[0-9]+)/i);
    if (slugMatch) return { slug: slugMatch[1], id: null };
    const fromUrl = cleaned.match(/\/item\/([A-Za-z0-9-]+)/);
    if (fromUrl) {
        const token = fromUrl[1];
        // slug without trailing numeric id? treat as slug anyway
        return { slug: token, id: null };
    }
    if (/^[0-9a-z]{10,14}$/.test(cleaned)) return { slug: null, id: cleaned };
    return { slug: cleaned.includes('-') ? cleaned : null, id: cleaned.includes('-') ? null : cleaned };
}

export async function runListingDetails(
    input: ActorInput,
    client: WallapopClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.listingUrls ?? [];
    const ids = input.listingIds ?? [];
    if (!urls.length && !ids.length) { ctx.log.warning(LogMessages.detailsSkip); return; }

    ctx.log.info(LogMessages.detailsStart(urls.length + ids.length));

    const targets = [
        ...urls.map((u) => extractSlugOrId(u)),
        ...ids.map((i) => extractSlugOrId(i)),
    ];

    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (target, index) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const slug = target.slug;
            const id = target.id;
            if (!slug && !id) {
                ctx.log.warning(LogMessages.detailsMissing(String(index)));
                return;
            }
            let detail;
            if (slug) {
                detail = await client.getItemDetail(slug);
            } else {
                detail = await client.getItemDetail(id!);
            }
            const core = detail.core;
            if (!core) { ctx.log.warning(LogMessages.detailsMissing(slug ?? id!)); return; }
            const itemUrl = slug
                ? `https://es.wallapop.com/item/${slug}`
                : `https://es.wallapop.com/item/${s(core.slug) ?? id}`;
            const record = mapListingDetail(core, detail.page, detail.sellerPage, itemUrl);
            const ok = await ctx.pushData(record, `detail:${record.item_id ?? `t-${index}`}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(slugOf(target) ?? String(index)));
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}

function slugOf(t: { slug: string | null; id: string | null }): string | null {
    return t.slug ?? t.id;
}
