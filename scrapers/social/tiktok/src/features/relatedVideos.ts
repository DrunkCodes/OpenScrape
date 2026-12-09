import type { ActorInput, RunContext } from '../types.js';
import type { TikTokClient } from '../utils/tiktokClient.js';
import { mapVideo } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import type { TikTokRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { extractVideoId, parseTikTokUrl } from '../utils/urlParse.js';
import { ENRICH_CONCURRENCY, SESSION_TASK_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import { enrichVideos } from '../utils/enrichVideo.js';

function collectSourceIds(input: ActorInput): Array<{ id: string; url: string }> {
    const out: Array<{ id: string; url: string }> = [];
    const seen = new Set<string>();
    for (const raw of input.relatedVideoUrls ?? []) {
        const parsed = parseTikTokUrl(raw);
        const id = parsed.videoId || extractVideoId(raw);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push({
            id,
            url: parsed.kind === 'video' ? parsed.url : `https://www.tiktok.com/video/${id}`,
        });
    }
    for (const raw of input.relatedVideoIds ?? []) {
        const id = extractVideoId(String(raw));
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push({ id, url: `https://www.tiktok.com/video/${id}` });
    }
    if (!out.length) {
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
    }
    return out;
}

/**
 * Related videos for seed URLs — seeds processed with limited concurrency;
 * browser session work is serialized.
 */
export async function runRelatedVideos(
    input: ActorInput,
    client: TikTokClient,
    ctx: RunContext,
    state: TikTokRunState,
    maxItems: number,
): Promise<void> {
    const sources = collectSourceIds(input);
    if (!sources.length) {
        ctx.log.warning(LogMessages.relatedSkip);
        return;
    }

    const region = (input.region ?? 'US').toUpperCase();
    const limit = Math.min(Math.max(input.relatedMaxResults ?? 16, 1), 30);
    let saved = 0;
    const tokenSession = ctx.tokenSession;

    if (!tokenSession) {
        ctx.log.warning(LogMessages.relatedUnavailable);
        return;
    }

    ctx.log.info(
        `Related Videos: ${sources.length} source(s), up to ${SESSION_TASK_CONCURRENCY} in parallel`,
    );

    await mapWithConcurrency(sources, SESSION_TASK_CONCURRENCY, async (source) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.relatedStart(source.id));
        try {
            let videos = await tokenSession.relatedVideos(source.url, limit);
            const fetchEngagement = input.videoRelatedFetchEngagement !== false;
            const fetchAccount = input.videoRelatedFetchAccountDetails === true;
            if (videos.length && (fetchEngagement || fetchAccount)) {
                videos = await enrichVideos(client, videos, {
                    fetchEngagement,
                    fetchAccountDetails: fetchAccount,
                    concurrency: ENRICH_CONCURRENCY,
                });
            }
            let position = 0;
            for (const video of videos) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const record = mapVideo(video, region, 'related', position, {
                    relatedToVideoId: source.id,
                });
                const ok = await ctx.pushData(record, `rv:${source.id}:${video.id}`);
                if (!ok) return;
                saved += 1;
            }
            if (!videos.length) {
                ctx.log.warning(LogMessages.relatedEmpty(source.id));
            }
        } catch (err) {
            ctx.log.warning(`Related ${source.id}: ${safeErrorMessage(err)}`);
        }
    });

    ctx.log.info(LogMessages.relatedDone(saved));
}
