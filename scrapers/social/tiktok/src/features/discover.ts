import type { ActorInput, RunContext } from '../types.js';
import type { TikTokClient } from '../utils/tiktokClient.js';
import { CHALLENGE_DETAIL_PATH, DISCOVER_PATH } from '../utils/constants.js';
import { parseDiscoverPayload, type TikTokHashtag } from '../utils/parse.js';
import { mapHashtag, mapSound } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import type { TikTokRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';

async function hydrateHashtagDetail(
    client: TikTokClient,
    tag: TikTokHashtag,
): Promise<TikTokHashtag> {
    try {
        const payload = await client.getJson(CHALLENGE_DETAIL_PATH, {
            params: client.baseParams({
                challengeName: tag.name,
                language: 'en',
            }),
            referer: `https://www.tiktok.com/tag/${encodeURIComponent(tag.name)}`,
            sign: true,
        });
        const challengeInfo =
            (payload.challengeInfo as Record<string, unknown>) ||
            (payload.challenge as Record<string, unknown>) ||
            {};
        const challenge =
            (challengeInfo.challenge as Record<string, unknown>) || challengeInfo;
        const stats = (challengeInfo.stats as Record<string, unknown>) || {};
        const id = challenge.id != null ? String(challenge.id) : tag.id;
        const name = String(challenge.title ?? challenge.chaName ?? tag.name).replace(/^#/, '');
        const viewCount =
            stats.viewCount != null
                ? Number(stats.viewCount)
                : stats.videoCount != null
                  ? Number(stats.videoCount)
                  : tag.views;
        const videoCount = stats.videoCount != null ? Number(stats.videoCount) : null;
        return {
            ...tag,
            id,
            name: name || tag.name,
            views: Number.isFinite(viewCount) && viewCount > 0 ? viewCount : tag.views,
            videoCount,
            description: challenge.desc != null ? String(challenge.desc) : tag.description ?? null,
            coverUrl:
                typeof challenge.coverLarger === 'string'
                    ? challenge.coverLarger
                    : typeof challenge.profileLarger === 'string'
                      ? challenge.profileLarger
                      : tag.coverUrl,
            source: 'discover+challenge_detail',
        };
    } catch {
        return tag;
    }
}

/**
 * Discover trending hashtags + sounds (pure HTTP).
 * Optional challenge/detail hydrate for deeper hashtag stats.
 */
export async function runDiscover(
    input: ActorInput,
    client: TikTokClient,
    ctx: RunContext,
    state: TikTokRunState,
    maxItems: number,
): Promise<void> {
    const region = (input.region ?? 'US').toUpperCase();
    const maxH = Math.min(Math.max(input.discoverMaxHashtags ?? 40, 1), 100);
    const maxS = Math.min(Math.max(input.discoverMaxSounds ?? 20, 1), 100);
    const hydrate = input.discoverHydrateDetails !== false;

    ctx.log.info(LogMessages.discoverStart);

    try {
        const payload = await client.getJson(DISCOVER_PATH, {
            referer: 'https://www.tiktok.com/',
        });
        let { hashtags, sounds } = parseDiscoverPayload(payload);
        hashtags = hashtags.slice(0, maxH);
        sounds = sounds.slice(0, maxS);

        if (hydrate && hashtags.length) {
            ctx.log.info(LogMessages.discoverHydrate(hashtags.length));
            hashtags = await mapWithConcurrency(hashtags, DETAIL_CONCURRENCY, async (h) =>
                hydrateHashtagDetail(client, h),
            );
        }

        let hSaved = 0;
        let position = 0;
        for (const tag of hashtags) {
            if (!(await state.canContinue(maxItems))) break;
            position += 1;
            const record = mapHashtag(tag, region, position);
            if (tag.videoCount != null && Number.isFinite(tag.videoCount)) {
                record.videoCount = tag.videoCount;
            }
            if (tag.description) record.description = tag.description;
            const ok = await ctx.pushData(record, `dh:${tag.name.toLowerCase()}`);
            if (!ok) break;
            hSaved += 1;
        }

        let sSaved = 0;
        position = 0;
        for (const sound of sounds) {
            if (!(await state.canContinue(maxItems))) break;
            position += 1;
            const record = mapSound(sound, region, position);
            const ok = await ctx.pushData(record, `ds:${sound.id}`);
            if (!ok) break;
            sSaved += 1;
        }

        ctx.log.info(LogMessages.discoverDone(hSaved, sSaved));
    } catch (err) {
        ctx.log.warning(`Discover failed: ${safeErrorMessage(err)}`);
        ctx.log.info(LogMessages.discoverDone(0, 0));
    }
}
