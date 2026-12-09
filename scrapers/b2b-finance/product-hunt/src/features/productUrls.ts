/**
 * Product URLs mode — collect full details for specific launch pages.
 */

import type { NormalizedInput, RunContext } from '../types.js';
import type { PhClient } from '../utils/phClient.js';
import { parseFeed } from '../utils/feedParser.js';
import { extractProductSlugFromUrl } from '../utils/launchPage.js';
import type { LaunchCandidate } from '../utils/launchCollector.js';
import type { RunState } from '../utils/runState.js';
import { enrichAndPush } from '../utils/launchCollector.js';

export async function runProductUrls(
    input: NormalizedInput,
    client: PhClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = input.productUrls;
    ctx.log.info(`Product URLs: ${urls.length} URL(s)`);

    for (let i = 0; i < urls.length; i++) {
        if (!(await state.canContinue())) break;
        const url = urls[i];

        // Normalize to the canonical product page.
        const slug = extractProductSlugFromUrl(url);
        const canonicalUrl = slug ? `https://www.producthunt.com/products/${slug}` : url;

        // Try to discover the launch in the current feed first (gives the post
        // ID, exact title, tagline, and author).
        let candidate: LaunchCandidate | null = null;
        try {
            const xml = await client.fetchText('https://www.producthunt.com/feed', {
                referer: 'https://www.producthunt.com/',
            });
            const entries = parseFeed(xml);
            const entry = entries.find((e) => e.productUrl === canonicalUrl);
            if (entry) {
                candidate = {
                    postId: entry.postId,
                    productName: entry.productName,
                    tagline: entry.tagline,
                    productUrl: entry.productUrl,
                    outboundLinkUrl: entry.outboundLinkUrl,
                    authorName: entry.authorName,
                    publishedAt: entry.publishedAt,
                };
            }
        } catch {
            /* fall through to direct collection */
        }

        // Direct collection when the launch is not in the current feed.
        if (!candidate) {
            const titleGuess = slug
                ? slug
                      .split('-')
                      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
                      .join(' ')
                : canonicalUrl;
            candidate = {
                postId: null,
                productName: titleGuess,
                tagline: null,
                productUrl: canonicalUrl,
                outboundLinkUrl: null,
                authorName: null,
                publishedAt: null,
            };
        }

        try {
            await enrichAndPush(input, client, ctx, candidate, 'product_details');
        } catch {
            ctx.log.error(`Launch ${i + 1} could not be collected. Try again shortly.`);
        }
    }
}
