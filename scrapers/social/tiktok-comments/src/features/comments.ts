import type { ActorInput, RunContext } from '../types.js';
import type { TikTokClient } from '../utils/tiktokClient.js';
import { COMMENT_LIST_PATH } from '../utils/constants.js';
import { parseComments } from '../utils/parse.js';
import { mapComment } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import type { TikTokRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { extractVideoId, parseTikTokUrl } from '../utils/urlParse.js';
import { COMMENT_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import { resolveTagsForKeyword } from '../utils/keywordTags.js';

function collectExplicitVideoIds(input: ActorInput): Array<{ id: string; url: string }> {
    const out: Array<{ id: string; url: string }> = [];
    const seen = new Set<string>();
    const add = (id: string, url: string) => {
        if (!id || seen.has(id)) return;
        seen.add(id);
        out.push({ id, url });
    };

    for (const raw of input.commentVideoUrls ?? []) {
        const parsed = parseTikTokUrl(raw);
        const id = parsed.videoId || extractVideoId(raw);
        if (!id) continue;
        add(id, parsed.kind === 'video' ? parsed.url : `https://www.tiktok.com/video/${id}`);
    }
    for (const raw of input.commentVideoIds ?? []) {
        const id = extractVideoId(String(raw));
        if (!id) continue;
        add(id, `https://www.tiktok.com/video/${id}`);
    }
    return out;
}

/**
 * Comments via:
 *  1) keyword video search (commentKeywords)
 *  2) explicit video URLs/IDs
 *  3) videos collected earlier in this run
 * Optional min-likes filter (commentMinDiggs).
 */
export async function runComments(
    input: ActorInput,
    client: TikTokClient,
    ctx: RunContext,
    state: TikTokRunState,
    maxItems: number,
): Promise<void> {
    const fromSearch = input.commentsFromSearchResults === true;
    const fromSearchMax = Math.min(Math.max(input.commentsFromSearchMaxVideos ?? 10, 1), 50);
    const commentKeywords = (input.commentKeywords ?? []).map((k) => k.trim()).filter(Boolean);
    const videosPerKw = Math.min(Math.max(input.commentSearchMaxVideos ?? 5, 1), 50);
    const minDiggs = Math.max(input.commentMinDiggs ?? 0, 0);
    const tokenSession = ctx.tokenSession;

    const explicit = collectExplicitVideoIds(input);
    const targets: Array<{ id: string; url: string }> = [...explicit];
    const seen = new Set(explicit.map((t) => t.id));

    // Keyword → discover videos → comment on them
    if (commentKeywords.length && tokenSession) {
        for (const kw of commentKeywords) {
            if (!(await state.canContinue(maxItems))) break;
            ctx.log.info(`Comments: finding videos for keyword "${kw}" (max ${videosPerKw})`);
            try {
                const tags = await resolveTagsForKeyword(client, kw, {
                    maxTags: 3,
                    useSuggestions: true,
                });
                const { videos } = await tokenSession.searchVideos(kw, videosPerKw, {
                    preferredTags: tags.tags,
                });
                let added = 0;
                for (const v of videos) {
                    if (!v.id || seen.has(v.id)) continue;
                    seen.add(v.id);
                    targets.push({
                        id: v.id,
                        url: v.url || `https://www.tiktok.com/video/${v.id}`,
                    });
                    added += 1;
                    if (added >= videosPerKw) break;
                }
                ctx.log.info(`Comments keyword "${kw}": ${added} video(s) queued`);
            } catch (err) {
                ctx.log.warning(`Comments keyword "${kw}": ${safeErrorMessage(err)}`);
            }
        }
    } else if (commentKeywords.length && !tokenSession) {
        ctx.log.warning(
            'Comments keyword search needs a data session — skipped keyword video discovery',
        );
    }

    if (fromSearch) {
        const collected = await state.getCollectedVideos(fromSearchMax * 2);
        let added = 0;
        for (const v of collected) {
            if (seen.has(v.id)) continue;
            seen.add(v.id);
            targets.push(v);
            added += 1;
            if (added >= fromSearchMax) break;
        }
        ctx.log.info(LogMessages.commentsTargets(explicit.length, added, fromSearchMax));
    }

    if (!targets.length) {
        ctx.log.warning(
            commentKeywords.length
                ? 'Comments is on but no videos were found for the given keywords/URLs — skipped'
                : fromSearch
                  ? LogMessages.commentsSkipFromRun
                  : LogMessages.commentsSkip,
        );
        return;
    }

    const region = (input.region ?? 'US').toUpperCase();
    // Fetch a bit more when filtering by likes so we can still fill the cap
    const want = Math.min(Math.max(input.commentsMaxResults ?? 30, 1), 100);
    const fetchLimit = minDiggs > 0 ? Math.min(want * 3, 100) : want;
    let saved = 0;

    ctx.log.info(
        `Comments: ${targets.length} video(s), up to ${COMMENT_CONCURRENCY} in parallel` +
            (minDiggs > 0 ? `, min likes ${minDiggs}` : ''),
    );

    await mapWithConcurrency(targets, COMMENT_CONCURRENCY, async (target) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.commentsStart(target.id, want));

        try {
            let rawComments: Array<Record<string, unknown>> = [];

            if (tokenSession) {
                rawComments = await tokenSession.comments(target.url, target.id, fetchLimit);
            }

            if (!rawComments.length) {
                try {
                    const payload = await client.getJson(COMMENT_LIST_PATH, {
                        params: client.baseParams({
                            aweme_id: target.id,
                            count: Math.min(fetchLimit, 50),
                            cursor: 0,
                        }),
                        referer: target.url,
                        sign: true,
                    });
                    const parsed = parseComments(payload, target.id, fetchLimit);
                    for (const c of parsed) {
                        rawComments.push(c as unknown as Record<string, unknown>);
                    }
                } catch {
                    /* ignore */
                }
            }

            let position = 0;
            const first = rawComments[0];
            const alreadyParsed =
                Boolean(first) && 'text' in first && 'id' in first && !('cid' in first);

            const pushOne = async (c: {
                id: string;
                text: string;
                createTime: number | null;
                diggCount: number;
                replyCount: number;
                author: string | null;
                authorId: string | null;
            }): Promise<boolean> => {
                if (minDiggs > 0 && c.diggCount < minDiggs) return true;
                if (!(await state.canContinue(maxItems))) return false;
                if (c.author) void state.noteCommenter(c.author);
                if (position >= want) return false;
                position += 1;
                const record = mapComment(
                    {
                        id: c.id,
                        text: c.text,
                        createTime: c.createTime,
                        diggCount: c.diggCount,
                        replyCount: c.replyCount,
                        author: c.author,
                        authorId: c.authorId,
                        videoId: target.id,
                        url: target.url,
                        source: 'comment_list',
                    },
                    region,
                    position,
                );
                if (!record.commentId) {
                    position -= 1;
                    return true;
                }
                const ok = await ctx.pushData(record, `cm:${target.id}:${record.commentId}`);
                if (!ok) return false;
                saved += 1;
                return true;
            };

            if (alreadyParsed) {
                for (const c of rawComments) {
                    const cont = await pushOne({
                        id: String(c.id ?? ''),
                        text: String(c.text ?? ''),
                        createTime:
                            typeof c.createTime === 'number'
                                ? c.createTime
                                : c.create_time != null
                                  ? Number(c.create_time)
                                  : null,
                        diggCount: Number(c.diggCount ?? c.digg_count ?? 0),
                        replyCount: Number(c.replyCount ?? c.reply_count ?? 0),
                        author: (c.author as string) ?? null,
                        authorId: c.authorId != null ? String(c.authorId) : null,
                    });
                    if (!cont) return;
                    if (position >= want) break;
                }
            } else {
                const parsed = parseComments({ comments: rawComments }, target.id, fetchLimit);
                for (const c of parsed) {
                    const cont = await pushOne({
                        id: c.id,
                        text: c.text,
                        createTime: c.createTime,
                        diggCount: c.diggCount,
                        replyCount: c.replyCount,
                        author: c.author,
                        authorId: c.authorId,
                    });
                    if (!cont) return;
                    if (position >= want) break;
                }
            }

            if (!position) {
                ctx.log.warning(LogMessages.commentsEmpty(target.id));
            }
        } catch (err) {
            ctx.log.warning(`Comments ${target.id}: ${safeErrorMessage(err)}`);
        }
    });

    ctx.log.info(LogMessages.commentsDone(saved));
}
