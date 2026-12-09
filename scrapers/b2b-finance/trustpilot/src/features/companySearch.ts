/**
 * Company search.
 *
 * Results are collected page by page and pushed in small enriched chunks, so the
 * dataset grows live and memory stays bounded on large runs. Company details
 * enrich the same row — they never filter a company out.
 *
 * Speed: exactly one page is kept in flight ahead of the current one. While a
 * page's companies are being enriched, the next page (or the next task's first
 * page) is already downloading, so page latency never sits idle on the clock.
 */
import type { CompanyRecord, NormalizedInput, NormalizedSearchTask } from '../types.js';
import { RunState } from '../utils/runState.js';
import { getPageProps, parseSearchPage } from '../utils/parse.js';
import { searchUrl } from '../utils/slugs.js';
import type { TrustpilotClient } from '../utils/trustpilotClient.js';
import { enrichAndPush, streamChunkSize } from './listingHelpers.js';
import type { FeatureContext } from './types.js';

export interface DiscoveryResult {
    collected: number;
    emptyTasks: string[];
}

interface SearchPage {
    companies: CompanyRecord[];
    totalPages: number;
}

export async function runCompanySearch(
    input: NormalizedInput,
    client: TrustpilotClient,
    ctx: FeatureContext,
): Promise<DiscoveryResult> {
    const state = new RunState(input.maxItems);
    const maxPages = Math.max(1, Math.min(input.maxPagesPerTask, 50));
    const chunkSize = streamChunkSize(input);
    const emptyTasks: string[] = [];

    /** Never rejects: a failed page resolves to null and the caller warns. */
    const fetchPage = async (task: NormalizedSearchTask, page: number): Promise<SearchPage | null> => {
        try {
            const { body } = await client.fetchHtml(searchUrl(task.query, page, task.country || undefined));
            const parsed = parseSearchPage(getPageProps(body) ?? {}, {
                featureType: 'search',
                query: task.query,
                taskIndex: task.taskIndex,
                taskLabel: task.label,
            });
            return { companies: parsed.companies, totalPages: parsed.pagination?.totalPages ?? 1 };
        } catch {
            return null;
        }
    };

    let lookahead: Promise<SearchPage | null> | null = null;

    for (let taskIndex = 0; taskIndex < input.searchTasks.length; taskIndex += 1) {
        const task = input.searchTasks[taskIndex];
        if (!ctx.state.canContinue() || !state.canContinue()) break;

        ctx.log.info(
            `Task ${task.taskIndex + 1}: "${task.query}" (max ${task.maxResults}, up to ${maxPages} result pages)`,
        );

        let pending: CompanyRecord[] = [];
        let accepted = 0;

        for (let page = 1; page <= maxPages; page += 1) {
            if (!ctx.state.canContinue() || !state.canContinue() || accepted >= task.maxResults) break;

            const currentPage = lookahead ?? fetchPage(task, page);
            lookahead = null;

            const parsed = await currentPage;
            if (!parsed) {
                ctx.log.warning('Part of this task could not be completed — the data source is busy right now.');
                break;
            }

            const pageCompanies = parsed.companies;
            if (!pageCompanies.length) break;

            for (const company of pageCompanies) {
                if (accepted >= task.maxResults) break;
                pending.push(company);
                accepted += 1;
            }

            ctx.log.info(`Result page ${page}: ${pageCompanies.length} found (${accepted} queued)`);

            // Start the next page now so its latency hides behind enrichment.
            const nextTask = input.searchTasks[taskIndex + 1];
            const moreOfTask = page < maxPages && page < parsed.totalPages && accepted < task.maxResults;
            if (moreOfTask) lookahead = fetchPage(task, page + 1);
            else if (nextTask) lookahead = fetchPage(nextTask, 1);

            while (pending.length >= chunkSize) {
                const batch = pending.splice(0, chunkSize);
                if (!(await enrichAndPush(batch, input, client, ctx, state))) {
                    pending = [];
                    break;
                }
            }

            if (page >= parsed.totalPages) break;
        }

        if (pending.length) await enrichAndPush(pending, input, client, ctx, state);

        if (accepted === 0) {
            emptyTasks.push(task.label);
            ctx.log.warning(`No companies found for "${task.query}".`);
        }
    }

    return { collected: state.getTotalPushed(), emptyTasks };
}
