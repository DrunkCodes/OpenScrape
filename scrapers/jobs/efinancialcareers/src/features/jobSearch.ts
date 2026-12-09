import type { ActorInput, JobSearchRecord, RunContext } from '../types.js';
import type { EfinancialcareersClient } from '../utils/efinancialcareersClient.js';
import { searchPath } from '../utils/efinancialcareersClient.js';
import { enrichSearchCard, mapSearchCard, parseJobDetail, parseSearchCards } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, KEYWORD_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

/** Search documents hold ~20 cards each. */
const CARDS_PER_PAGE = 20;

export async function runJobSearch(
    input: ActorInput,
    client: EfinancialcareersClient,
    host: string,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const keywords = (input.jobKeywords?.length
        ? input.jobKeywords
        : input.jobKeyword?.trim()
          ? [input.jobKeyword.trim()]
          : [])
        .map((k) => k.trim())
        .filter(Boolean);
    if (input.jobTitle?.trim() && !keywords.includes(input.jobTitle.trim())) {
        keywords.push(input.jobTitle.trim());
    }

    if (!keywords.length) {
        ctx.log.warning(LogMessages.searchSkipNoKeywords);
        return;
    }

    const amount = Math.min(Math.max(input.jobsPerQuery ?? 10, 1), 200);
    const fetchDetails = input.fetchJobDetails === true;
    const location = input.jobLocation?.trim() || undefined;

    ctx.log.info(`Job Search: ${keywords.length} quer${keywords.length === 1 ? 'y' : 'ies'}, up to ${amount} result(s) each`);

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword, kwIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (kwIndex > 0) await jitterPause();
        const label = location ? `${keyword} in ${location}` : keyword;
        ctx.log.info(LogMessages.searchStart(label, amount));

        const path = searchPath(keyword, location);
        const pending: JobSearchRecord[] = [];
        let collected = 0;
        let page = 1;

        while (collected < amount && (await state.canContinue(maxItems))) {
            let html: string | null;
            try {
                html = await client.fetchSearchPage(path, page);
            } catch {
                ctx.log.warning(LogMessages.detailsFailed(label));
                break;
            }
            if (!html) {
                if (page === 1) ctx.log.warning(LogMessages.searchNoResults(label));
                else ctx.log.info(LogMessages.searchNoMore(page));
                break;
            }
            const cards = parseSearchCards(html, host);
            if (!cards.length) {
                if (page === 1) ctx.log.warning(LogMessages.searchNoResults(label));
                else ctx.log.info(LogMessages.searchNoMore(page));
                break;
            }
            ctx.log.info(LogMessages.searchPage(page, cards.length));

            for (const card of cards) {
                if (collected >= amount) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapSearchCard(
                    card,
                    `${client.baseUrl()}${path}${page > 1 ? `?page=${page}` : ''}`,
                    keyword || null,
                    collected,
                );
                if (!fetchDetails) {
                    const ok = await ctx.pushData(record, `search:${record.job_id ?? collected}`);
                    if (!ok) return;
                } else {
                    pending.push(record);
                }
            }

            if (collected >= amount) break;
            if (cards.length < CARDS_PER_PAGE) break;
            page += 1;
            await jitterPause();
        }

        if (!collected) {
            ctx.log.warning(LogMessages.searchNoResults(label));
        }

        if (fetchDetails && pending.length && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(pending.length));
            let enriched = 0;
            await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                if (!base.job_id) {
                    await ctx.pushData(base, `search:${base.position}`);
                    return;
                }
                try {
                    const detailHtml = await client.fetchJobDetail(base.job_id);
                    const detail = detailHtml ? parseJobDetail(detailHtml, host, base.job_url) : null;
                    if (detail) {
                        const ok = await ctx.pushData(enrichSearchCard(base, detail), `search:${base.job_id}`);
                        if (ok) enriched += 1;
                    } else {
                        await ctx.pushData(base, `search:${base.job_id}`);
                    }
                } catch {
                    ctx.log.warning(LogMessages.enrichFailed(base.job_id ?? 'unknown'));
                    await ctx.pushData(base, `search:${base.job_id}`);
                }
            });
            ctx.log.info(LogMessages.enrichDone(enriched));
        }
    });
    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}
