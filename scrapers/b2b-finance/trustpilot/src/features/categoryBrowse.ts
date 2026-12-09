/**
 * Category browse — discover companies listed under a Trustpilot category.
 * Same streaming / enrich-in-place behaviour as company search, and the same
 * one-page lookahead so page latency hides behind detail enrichment.
 */
import type { CompanyRecord, NormalizedInput } from '../types.js';
import { RunState } from '../utils/runState.js';
import { getPageProps, parseCategoryPage } from '../utils/parse.js';
import { categoryUrl } from '../utils/slugs.js';
import type { TrustpilotClient } from '../utils/trustpilotClient.js';
import { enrichAndPush, streamChunkSize } from './listingHelpers.js';
import type { FeatureContext } from './types.js';

interface CategoryPage {
    companies: CompanyRecord[];
    totalPages: number;
}

export async function runCategoryBrowse(
    input: NormalizedInput,
    client: TrustpilotClient,
    ctx: FeatureContext,
): Promise<void> {
    const state = new RunState(input.maxItems);
    const maxPages = Math.max(1, Math.min(input.maxPagesPerTask, 50));
    const chunkSize = streamChunkSize(input);

    /** Never rejects: a failed page resolves to null and the caller warns. */
    const fetchPage = async (category: string, page: number): Promise<CategoryPage | null> => {
        try {
            const { body } = await client.fetchHtml(categoryUrl(category, page));
            const parsed = parseCategoryPage(getPageProps(body) ?? {}, {
                featureType: 'category',
                categoryId: category,
                taskLabel: category,
            });
            return { companies: parsed.companies, totalPages: parsed.pagination?.totalPages ?? 1 };
        } catch {
            return null;
        }
    };

    let lookahead: Promise<CategoryPage | null> | null = null;

    for (let categoryIndex = 0; categoryIndex < input.categories.length; categoryIndex += 1) {
        const category = input.categories[categoryIndex];
        if (!ctx.state.canContinue() || !state.canContinue()) break;

        ctx.log.info(`Category "${category}" (max ${input.categoryMaxResults}, up to ${maxPages} pages)`);

        let pending: CompanyRecord[] = [];
        let accepted = 0;

        for (let page = 1; page <= maxPages; page += 1) {
            if (!ctx.state.canContinue() || !state.canContinue() || accepted >= input.categoryMaxResults) break;

            const currentPage = lookahead ?? fetchPage(category, page);
            lookahead = null;

            const parsed = await currentPage;
            if (!parsed) {
                ctx.log.warning('Part of this category could not be completed — the data source is busy right now.');
                break;
            }

            const pageCompanies = parsed.companies;
            if (!pageCompanies.length) break;

            for (const company of pageCompanies) {
                if (accepted >= input.categoryMaxResults) break;
                pending.push(company);
                accepted += 1;
            }

            ctx.log.info(`Category page ${page}: ${pageCompanies.length} found (${accepted} queued)`);

            // Start the next page now so its latency hides behind enrichment.
            const nextCategory = input.categories[categoryIndex + 1];
            const moreOfCategory =
                page < maxPages && page < parsed.totalPages && accepted < input.categoryMaxResults;
            if (moreOfCategory) lookahead = fetchPage(category, page + 1);
            else if (nextCategory) lookahead = fetchPage(nextCategory, 1);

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
        if (accepted === 0) ctx.log.warning(`No companies found in category "${category}".`);
    }
}
