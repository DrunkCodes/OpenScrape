/**
 * POSTS: create post (+media), reply (+media), quote (+media), delete post.
 */

import { WRITE_PATHS } from '../config/constants.js';
import type { WriteClient } from '../clients/writeClient.js';
import type { NormalizedInput, ReplyOptionMode, RunContext } from '../types.js';
import { buildQuoteAttachmentUrl, extractTweetId } from '../utils/urlParser.js';
import { uniqueStrings } from '../utils/batching.js';
import { buildMedia, mediaSummary, runAction, textPreview, type RunState } from './shared.js';

function buildReplyOption(
    mode: ReplyOptionMode | undefined,
    regions: string[] | undefined,
): Record<string, unknown> | undefined {
    if (!mode) return undefined;
    const opt: Record<string, unknown> = { mode };
    if (mode === 'regions' && regions?.length) opt.regions = regions;
    return opt;
}

export async function runPosts(input: NormalizedInput, client: WriteClient, ctx: RunContext, state: RunState): Promise<void> {
    // --- Create posts ---
    for (const item of input.createPosts) {
        const text = (item.text ?? '').trim();
        const media = buildMedia(item);
        const withMedia = media.length > 0;
        const replyOption = buildReplyOption(item.replyOptionMode, item.replyOptionRegions);
        const validationError = !text ? 'Skipped — create post requires non-empty text.' : null;

        await runAction(
            ctx,
            state,
            {
                actionType: 'create_post',
                inputRef: textPreview(text) || '(empty)',
                plannedRequest: {
                    endpoint: withMedia ? 'create-post-with-media' : 'create-post',
                    text: textPreview(text, 200),
                    media: mediaSummary(media),
                    replyOption: replyOption ?? null,
                    disableLinkPreview: item.disableLinkPreview ?? false,
                },
                validationError,
            },
            async () => {
                const body: Record<string, unknown> = { text };
                if (withMedia) body.media = media;
                if (replyOption) body.replyOption = replyOption;
                if (item.disableLinkPreview) body.disableLinkPreview = true;
                const res = await client.postCreate(withMedia ? WRITE_PATHS.createPostWithMedia : WRITE_PATHS.createPost, body);
                return { resultId: res.tweetId, resultUrl: res.url, raw: res.raw };
            },
        );
    }

    // --- Replies ---
    for (const item of input.replies) {
        const tweetId = item.tweetId?.trim() || (item.tweetUrl ? extractTweetId(item.tweetUrl) : null);
        const text = (item.text ?? '').trim();
        const media = buildMedia(item);
        const withMedia = media.length > 0;
        const validationError = !tweetId
            ? 'Skipped — reply requires a target tweetId or tweetUrl.'
            : !text
              ? 'Skipped — reply requires non-empty text.'
              : null;

        await runAction(
            ctx,
            state,
            {
                actionType: 'reply',
                inputRef: tweetId ?? item.tweetUrl ?? '(no target)',
                targetId: tweetId,
                plannedRequest: {
                    endpoint: withMedia ? 'reply-post-with-media' : 'reply-post',
                    tweetId,
                    text: textPreview(text, 200),
                    media: mediaSummary(media),
                    disableLinkPreview: item.disableLinkPreview ?? false,
                },
                validationError,
            },
            async () => {
                const body: Record<string, unknown> = { text, tweetId };
                if (withMedia) body.media = media;
                if (item.disableLinkPreview) body.disableLinkPreview = true;
                const res = await client.postCreate(withMedia ? WRITE_PATHS.replyPostWithMedia : WRITE_PATHS.replyPost, body);
                return { targetId: tweetId, resultId: res.tweetId, resultUrl: res.url, raw: res.raw };
            },
        );
    }

    // --- Quotes ---
    for (const item of input.quotes) {
        const parsed = item.tweetUrl ? extractTweetId(item.tweetUrl) : null;
        const tweetId = item.tweetId?.trim() || parsed;
        const text = (item.text ?? '').trim();
        const media = buildMedia(item);
        const withMedia = media.length > 0;
        const attachmentUrl = tweetId ? buildQuoteAttachmentUrl(tweetId, item.quotedUsername) : null;
        const validationError = !tweetId
            ? 'Skipped — quote requires a target tweetId or tweetUrl.'
            : !text
              ? 'Skipped — quote requires non-empty text.'
              : null;

        await runAction(
            ctx,
            state,
            {
                actionType: 'quote',
                inputRef: tweetId ?? item.tweetUrl ?? '(no target)',
                targetId: tweetId,
                plannedRequest: {
                    endpoint: withMedia ? 'create-post-quote-with-media' : 'create-post-quote',
                    attachmentUrl,
                    text: textPreview(text, 200),
                    media: mediaSummary(media),
                    disableLinkPreview: item.disableLinkPreview ?? false,
                },
                validationError,
            },
            async () => {
                const body: Record<string, unknown> = { text, attachmentUrl };
                if (withMedia) body.media = media;
                if (item.disableLinkPreview) body.disableLinkPreview = true;
                const res = await client.postCreate(withMedia ? WRITE_PATHS.quotePostWithMedia : WRITE_PATHS.quotePost, body);
                return { targetId: tweetId, resultId: res.tweetId, resultUrl: res.url, raw: res.raw };
            },
        );
    }

    // --- Deletes ---
    for (const tweetId of uniqueStrings(input.deleteTweetIds)) {
        await runAction(
            ctx,
            state,
            {
                actionType: 'delete_post',
                inputRef: tweetId,
                targetId: tweetId,
                plannedRequest: { endpoint: 'delete-post', tweetId },
            },
            async () => {
                const raw = await client.post(WRITE_PATHS.deletePost, { tweetId });
                return { targetId: tweetId, raw };
            },
        );
    }
}
