import type { ActorInput, JobSearchRecord, RunContext } from '../types.js';
import type { JobserveClient } from '../utils/jobserveClient.js';
import { enrichSearchCard, mapSearchCard, parseJobDetail, parseSearchCards } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, KEYWORD_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runJobSearch(
    input: ActorInput,
    client: JobserveClient,
    market: string,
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

    if (!keywords.length && !input.jobTitle?.trim()) {
        ctx.log.warning(LogMessages.searchSkipNoKeywords);
        return;
    }

    const queries = keywords.length ? keywords : [''];
    const amount = Math.min(Math.max(input.jobsPerQuery ?? 10, 1), 200);
    const fetchDetails = input.fetchJobDetails === true;

    ctx.log.info(`Job Search: ${queries.length}quer${queries.length === 1 ? 'y' : 'ies'}, up to ${amount} result(s) each`);

    await mapWithConcurrency(queries, KEYWORD_CONCURRENCY, async (keyword, kwIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (kwIndex > 0) await jitterPause();
        const label = keyword || input.jobTitle || 'all jobs';
        ctx.log.info(LogMessages.searchStart(label, amount));

        let started: Awaited<ReturnType<JobserveClient['startSearch']>>;
        try {
            started = await client.startSearch({
                keywords: keyword,
                title: input.jobTitle || undefined,
                location: input.jobLocation || undefined,
                jobType: input.jobType ?? 'any',
                daysBack: String(input.jobDaysBack ?? '7'),
                radiusMiles: input.radiusMiles ?? 50,
                remoteOnly: input.remoteOnly === true,
            });
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(label));
            return;
        }
        if (!started) {
            ctx.log.warning(LogMessages.searchNoResults(label));
            return;
        }

        const pending: JobSearchRecord[] = [];
        let collected = 0;
        let page = 1;
        let html: string | null = started.html;

        while (collected < amount && html && (await state.canContinue(maxItems))) {
            const cards = parseSearchCards(html, market);
            if (!cards.length) {
                ctx.log.info(LogMessages.searchNoMore(page));
                break;
            }
            ctx.log.info(LogMessages.searchPage(page, cards.length));

            for (const card of cards) {
                if (collected >= amount) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapSearchCard(
                    card,
                    market,
                    card.jobUrl ?? `https://www.jobserve.com/${market}/JobSearch.aspx?jid=${card.jobId}`,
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
            // 20 cards per page; stop when the page came back short.
            if (cards.length < 20) break;
            page += 1;
            await jitterPause();
            try {
                html = await client.fetchResultsPage(started.shid, page);
            } catch {
                ctx.log.warning(LogMessages.detailsFailed(label));
                html = null;
            }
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
                    const detailHtml = await client.fetchJobDetailPage(base.job_url);
                    const detail = detailHtml ? parseJobDetail(detailHtml, market, base.job_url) : null;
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
