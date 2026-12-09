/**
 * COMMUNITIES: create community post (+media), reply (+media), quote (+media),
 * join, leave.
 */

import { WRITE_PATHS } from '../config/constants.js';
import type { WriteClient } from '../clients/writeClient.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { uniqueStrings } from '../utils/batching.js';
import { buildQuoteAttachmentUrl, extractTweetId } from '../utils/urlParser.js';
import { buildMedia, mediaSummary, runAction, textPreview, type RunState } from './shared.js';

export async function runCommunities(
    input: NormalizedInput,
    client: WriteClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    // --- Community posts ---
    for (const item of input.communityPosts) {
        const communityId = (item.communityId ?? '').trim();
        const text = (item.text ?? '').trim();
        const media = buildMedia(item);
        const withMedia = media.length > 0;
        const validationError = !communityId
            ? 'Skipped — community post requires a communityId.'
            : !text
              ? 'Skipped — community post requires non-empty text.'
              : null;

        await runAction(
            ctx,
            state,
            {
                actionType: 'community_post',
                inputRef: communityId || '(no community)',
                targetId: communityId,
                plannedRequest: {
                    endpoint: withMedia ? 'create-community-post-with-media' : 'create-community-post',
                    communityId,
                    text: textPreview(text, 200),
                    media: mediaSummary(media),
                    disableLinkPreview: item.disableLinkPreview ?? false,
                },
                validationError,
            },
            async () => {
                const body: Record<string, unknown> = { text, communityId };
                if (withMedia) body.media = media;
                if (item.disableLinkPreview) body.disableLinkPreview = true;
                const res = await client.postCreate(
                    withMedia ? WRITE_PATHS.communityPostWithMedia : WRITE_PATHS.communityPost,
                    body,
                );
                return { targetId: communityId, resultId: res.tweetId, resultUrl: res.url, raw: res.raw };
            },
        );
    }

    // --- Community replies ---
    for (const item of input.communityReplies) {
        const communityId = (item.communityId ?? '').trim();
        const tweetId = item.tweetId?.trim() || (item.tweetUrl ? extractTweetId(item.tweetUrl) : null);
        const text = (item.text ?? '').trim();
        const media = buildMedia(item);
        const withMedia = media.length > 0;
        const validationError = !communityId
            ? 'Skipped — community reply requires a communityId.'
            : !tweetId
              ? 'Skipped — community reply requires a target tweetId or tweetUrl.'
              : !text
                ? 'Skipped — community reply requires non-empty text.'
                : null;

        await runAction(
            ctx,
            state,
            {
                actionType: 'community_reply',
                inputRef: tweetId ?? '(no target)',
                targetId: tweetId,
                plannedRequest: {
                    endpoint: withMedia ? 'reply-community-post-with-media' : 'reply-community-post',
                    communityId,
                    tweetId,
                    text: textPreview(text, 200),
                    media: mediaSummary(media),
                    disableLinkPreview: item.disableLinkPreview ?? false,
                },
                validationError,
            },
            async () => {
                const body: Record<string, unknown> = { text, tweetId, communityId };
                if (withMedia) body.media = media;
                if (item.disableLinkPreview) body.disableLinkPreview = true;
                const res = await client.postCreate(
                    withMedia ? WRITE_PATHS.communityReplyWithMedia : WRITE_PATHS.communityReply,
                    body,
                );
                return { targetId: tweetId, resultId: res.tweetId, resultUrl: res.url, raw: res.raw };
            },
        );
    }

    // --- Community quotes ---
    for (const item of input.communityQuotes) {
        const communityId = (item.communityId ?? '').trim();
        const tweetId = item.tweetId?.trim() || (item.tweetUrl ? extractTweetId(item.tweetUrl) : null);
        const text = (item.text ?? '').trim();
        const media = buildMedia(item);
        const withMedia = media.length > 0;
        const attachmentUrl = tweetId ? buildQuoteAttachmentUrl(tweetId, item.quotedUsername) : null;
        const validationError = !communityId
            ? 'Skipped — community quote requires a communityId.'
            : !tweetId
              ? 'Skipped — community quote requires a target tweetId or tweetUrl.'
              : !text
                ? 'Skipped — community quote requires non-empty text.'
                : null;

        await runAction(
            ctx,
            state,
            {
                actionType: 'community_quote',
                inputRef: tweetId ?? '(no target)',
                targetId: tweetId,
                plannedRequest: {
                    endpoint: withMedia ? 'create-community-quote-with-media' : 'create-community-quote',
                    communityId,
                    attachmentUrl,
                    text: textPreview(text, 200),
                    media: mediaSummary(media),
                    disableLinkPreview: item.disableLinkPreview ?? false,
                },
                validationError,
            },
            async () => {
                const body: Record<string, unknown> = { text, attachmentUrl, communityId };
                if (withMedia) body.media = media;
                if (item.disableLinkPreview) body.disableLinkPreview = true;
                const res = await client.postCreate(
                    withMedia ? WRITE_PATHS.communityQuoteWithMedia : WRITE_PATHS.communityQuote,
                    body,
                );
                return { targetId: tweetId, resultId: res.tweetId, resultUrl: res.url, raw: res.raw };
            },
        );
    }

    // --- Join ---
    for (const communityId of uniqueStrings(input.joinCommunityIds)) {
        await runAction(
            ctx,
            state,
            {
                actionType: 'join_community',
                inputRef: communityId,
                targetId: communityId,
                plannedRequest: { endpoint: 'join-community', communityId },
            },
            async () => {
                const raw = await client.post(WRITE_PATHS.communityJoin, { communityId });
                return { targetId: communityId, raw };
            },
        );
    }

    // --- Leave ---
    for (const communityId of uniqueStrings(input.leaveCommunityIds)) {
        await runAction(
            ctx,
            state,
            {
                actionType: 'leave_community',
                inputRef: communityId,
                targetId: communityId,
                plannedRequest: { endpoint: 'leave-community', communityId },
            },
            async () => {
                const raw = await client.post(WRITE_PATHS.communityLeave, { communityId });
                return { targetId: communityId, raw };
            },
        );
    }
}
