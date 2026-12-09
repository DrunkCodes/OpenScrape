import type { ActorInput, RunContext } from '../types.js';
import type { TikTokClient } from '../utils/tiktokClient.js';
import { SEARCH_PREVIEW_PATH } from '../utils/constants.js';
import { parseSuggestions } from '../utils/parse.js';
import { mapSuggestion } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { KEYWORD_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { TikTokRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

export async function runSearchSuggestions(
    input: ActorInput,
    client: TikTokClient,
    ctx: RunContext,
    state: TikTokRunState,
    maxItems: number,
): Promise<void> {
    const keywords = (
        input.suggestionKeywords?.length
            ? input.suggestionKeywords
            : input.videoKeywords?.length
              ? input.videoKeywords
              : input.searchKeywords ?? []
    )
        .map((k) => k.trim())
        .filter(Boolean);
    if (!keywords.length) {
        ctx.log.warning(LogMessages.suggestionsSkip);
        return;
    }

    const region = (input.region ?? 'US').toUpperCase();
    const limit = Math.min(Math.max(input.suggestionsMaxResults ?? 15, 1), 30);
    let saved = 0;

    ctx.log.info(
        `Search Suggestions: ${keywords.length} keyword(s), up to ${KEYWORD_CONCURRENCY} in parallel`,
    );

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.suggestionsStart(keyword));
        try {
            const payload = await client.getJson(SEARCH_PREVIEW_PATH, {
                params: { keyword, count: limit },
                referer: `https://www.tiktok.com/search?q=${encodeURIComponent(keyword)}`,
            });
            const suggestions = parseSuggestions(payload, { query: keyword, limit });
            let position = 0;
            for (const sug of suggestions) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const record = mapSuggestion(sug, region, position);
                if (input.includeRaw) {
                    record.rawData = sug.extra;
                }
                const ok = await ctx.pushData(record, `sug:${keyword}:${sug.content.toLowerCase()}`);
                if (!ok) return;
                saved += 1;
            }
        } catch (err) {
            ctx.log.warning(`Search suggestions failed for "${keyword}": ${safeErrorMessage(err)}`);
        }
    });

    ctx.log.info(LogMessages.suggestionsDone(saved));
}
