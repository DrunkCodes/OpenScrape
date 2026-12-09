/**
 * Tweet Translation — POST /tw-v2/tweet/translate per tweet id.
 */

import { API_PATHS } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { uniqueStrings } from '../utils/batching.js';
import { pushUnavailable, unavailableReasonFromError } from './shared.js';
import { ApiClientError } from '../utils/retry.js';

function str(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const s = String(value).trim();
    return s || null;
}

export async function runTranslate(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
): Promise<number> {
    const tweetIds = uniqueStrings(input.translateTweetIds);
    if (!tweetIds.length) return 0;

    let pushed = 0;

    for (const tweetId of tweetIds) {
        if (pushed >= input.maxItems) break;
        try {
            const payload = await client.post(API_PATHS.tweetTranslate, {
                tweetId,
                dstLang: input.translateTargetLang,
            });
            const data =
                payload && typeof payload === 'object' && 'data' in payload
                    ? (payload as { data: unknown }).data
                    : payload;
            const row = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};

            const record: Record<string, unknown> = {
                featureType: 'translation',
                scrapedAt: new Date().toISOString(),
                sourceUrl: `https://x.com/i/status/${tweetId}`,
                inputRef: tweetId,
                tweetId: str(row.tweetId) ?? tweetId,
                sourceLang: str(row.sourceLang) ?? str(row.srcLang) ?? str(row.source_lang),
                targetLang: str(row.targetLang) ?? str(row.dstLang) ?? input.translateTargetLang,
                originalText: str(row.originalText) ?? str(row.text),
                translatedText:
                    str(row.translatedText) ?? str(row.translation) ?? str(row.translated_text),
            };
            if (input.includeRaw) record.raw = payload;
            await ctx.pushData(record);
            pushed++;
        } catch (error) {
            if (error instanceof ApiClientError && error.code === 'auth') throw error;
            await pushUnavailable(
                ctx,
                tweetId,
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    ctx.log.info(`Translate pushed ${pushed} record(s) for ${tweetIds.length} tweet(s).`);
    return pushed;
}
