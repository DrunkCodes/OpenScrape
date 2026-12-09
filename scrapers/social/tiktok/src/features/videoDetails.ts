import type { ActorInput, RunContext } from '../types.js';
import type { TikTokClient } from '../utils/tiktokClient.js';
import {
    extractUniversalData,
    findItemStruct,
    parseOneItem,
} from '../utils/parse.js';
import { mapVideo } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { TikTokRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { extractVideoId, parseTikTokUrl } from '../utils/urlParse.js';
import { enrichVideos } from '../utils/enrichVideo.js';

function collectVideoTargets(input: ActorInput): Array<{ id: string; url: string }> {
    const out: Array<{ id: string; url: string }> = [];
    const seen = new Set<string>();

    for (const raw of input.videoUrls ?? []) {
        const parsed = parseTikTokUrl(raw);
        const id = parsed.videoId || extractVideoId(raw);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push({
            id,
            url: parsed.kind === 'video' ? parsed.url : `https://www.tiktok.com/video/${id}`,
        });
    }
    for (const raw of input.videoIds ?? []) {
        const id = extractVideoId(String(raw));
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push({ id, url: `https://www.tiktok.com/video/${id}` });
    }
    return out;
}

export async function runVideoDetails(
    input: ActorInput,
    client: TikTokClient,
    ctx: RunContext,
    state: TikTokRunState,
    maxItems: number,
): Promise<void> {
    const targets = collectVideoTargets(input);
    if (!targets.length) {
        ctx.log.warning(LogMessages.videoDetailsSkip);
        return;
    }

    const region = (input.region ?? 'US').toUpperCase();
    let saved = 0;

    ctx.log.info(
        `Video Details: ${targets.length} video(s), up to ${DETAIL_CONCURRENCY} in parallel`,
    );

    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (target, index) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.videoDetailsStart(target.id));
        try {
            const html = await client.getHtml(target.url, target.url);
            const scope = extractUniversalData(html);
            const detail = scope?.['webapp.video-detail'] as Record<string, unknown> | undefined;
            const statusCode = detail?.statusCode;
            if (statusCode != null && statusCode !== 0 && statusCode !== '0') {
                ctx.log.warning(LogMessages.videoDetailsMissing(target.id));
                return;
            }
            const item = scope ? findItemStruct(scope) : null;
            if (!item) {
                ctx.log.warning(LogMessages.videoDetailsMissing(target.id));
                return;
            }
            const video = parseOneItem(item, { source: 'page_rehydration' });
            if (!video) {
                ctx.log.warning(LogMessages.videoDetailsMissing(target.id));
                return;
            }
            const fetchEngagement = input.videoUrlFetchEngagement !== false;
            const fetchAccount = input.videoUrlFetchAccountDetails === true;
            let forMap = video;
            if (fetchEngagement || fetchAccount) {
                const rows = await enrichVideos(client, [video], {
                    fetchEngagement,
                    fetchAccountDetails: fetchAccount,
                    concurrency: 1,
                });
                if (rows[0]) forMap = rows[0];
            }
            const record = mapVideo(forMap, region, 'url', index + 1);
            if (input.includeRaw) {
                (record as { rawData?: Record<string, unknown> }).rawData = item;
            }
            const ok = await ctx.pushData(record, `vd:${video.id}`);
            if (ok) saved += 1;
        } catch (err) {
            ctx.log.warning(`Video details ${target.id}: ${safeErrorMessage(err)}`);
        }
    });

    ctx.log.info(LogMessages.videoDetailsDone(saved));
}
