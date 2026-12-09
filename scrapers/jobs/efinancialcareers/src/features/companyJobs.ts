import type { ActorInput, CompanyJobsRecord, RunContext } from '../types.js';
import type { EfinancialcareersClient } from '../utils/efinancialcareersClient.js';
import { companyPath } from '../utils/efinancialcareersClient.js';
import { enrichCompanyCard, mapCompanyCard, parseJobDetail, parseSearchCards } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, SELLER_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

/** Company documents hold ~20 cards each. */
const CARDS_PER_PAGE = 20;

export async function runCompanyJobs(
    input: ActorInput,
    client: EfinancialcareersClient,
    host: string,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const companies = (input.companyNames ?? []).map((c) => c.trim()).filter(Boolean);
    if (!companies.length) {
        ctx.log.warning(LogMessages.companySkip);
        return;
    }

    const amount = Math.min(Math.max(input.jobsPerCompany ?? 10, 1), 200);
    const fetchDetails = input.fetchJobDetails === true;

    await mapWithConcurrency(companies, SELLER_CONCURRENCY, async (company, cIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (cIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.companyStart(company, amount));

        const path = companyPath(company);
        const pending: CompanyJobsRecord[] = [];
        let collected = 0;
        let page = 1;

        while (collected < amount && (await state.canContinue(maxItems))) {
            let html: string | null;
            try {
                html = await client.fetchSearchPage(path, page);
            } catch {
                ctx.log.warning(LogMessages.detailsFailed(company));
                break;
            }
            if (!html) break;
            const cards = parseSearchCards(html, host);
            if (!cards.length) break;
            ctx.log.info(LogMessages.searchPage(page, cards.length));

            for (const card of cards) {
                if (collected >= amount) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapCompanyCard(
                    card,
                    `${client.baseUrl()}${path}${page > 1 ? `?page=${page}` : ''}`,
                    company,
                    collected,
                );
                if (!fetchDetails) {
                    const ok = await ctx.pushData(record, `company:${company}:${record.job_id ?? collected}`);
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
            ctx.log.warning(LogMessages.companyNotFound(company));
        }

        if (fetchDetails && pending.length && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(pending.length));
            let enriched = 0;
            await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                if (!base.job_id) {
                    await ctx.pushData(base, `company:${company}:${base.position}`);
                    return;
                }
                try {
                    const detailHtml = await client.fetchJobDetail(base.job_id);
                    const detail = detailHtml ? parseJobDetail(detailHtml, host, base.job_url) : null;
                    if (detail) {
                        const ok = await ctx.pushData(
                            enrichCompanyCard(base, detail),
                            `company:${company}:${base.job_id}`,
                        );
                        if (ok) enriched += 1;
                    } else {
                        await ctx.pushData(base, `company:${company}:${base.job_id}`);
                    }
                } catch {
                    ctx.log.warning(LogMessages.enrichFailed(base.job_id ?? 'unknown'));
                    await ctx.pushData(base, `company:${company}:${base.job_id}`);
                }
            });
            ctx.log.info(LogMessages.enrichDone(enriched));
        }
    });
    ctx.log.info(LogMessages.companyDone(await state.getTotalPushed()));
}
