/**
 * Reviews — collect customer reviews for specific companies as their own rows.
 *
 * Each review is written as an individual dataset row linked to its company, so
 * sentiment analysis, competitor tracking and LLM feeds are straightforward.
 * Reviews are capped per company and never filter the company out.
 *
 * Speed: companies are collected in parallel, and within a company the next
 * review page downloads while the current page's rows are being pushed.
 */
import type { DatasetRecord, NormalizedInput, ReviewRecord } from '../types.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { RunState } from '../utils/runState.js';
import { getPageProps, parseReviewPage } from '../utils/parse.js';
import { companyUnitFromPage } from '../utils/parse.js';
import { profileUrl, toDomain } from '../utils/slugs.js';
import type { TrustpilotClient } from '../utils/trustpilotClient.js';
import type { FeatureContext } from './types.js';

/** Reviews served per company page. */
export const REVIEWS_PAGE_SIZE = 20;

function str(value: unknown): string | null {
    const s = String(value ?? '').trim();
    return s ? s : null;
}

async function collectForCompany(
    rawUrl: string,
    input: NormalizedInput,
    client: TrustpilotClient,
    ctx: FeatureContext,
    state: RunState,
): Promise<number> {
    const domain = toDomain(rawUrl);
    if (!domain) {
        ctx.log.warning('Skipping a company reference that could not be recognised.');
        return 0;
    }

    const maxPages = Math.max(1, Math.ceil(input.maxReviewsPerCompany / REVIEWS_PAGE_SIZE));
    const seen = new Set<string>();
    let forCompany = 0;
    let companyId: string | null = null;
    let companyName: string | null = null;

    /** Never rejects: a failed page resolves to null and the caller stops. */
    const fetchPage = async (page: number): Promise<Record<string, unknown> | null> => {
        try {
            const { body } = await client.fetchHtml(profileUrl(domain, page));
            return getPageProps(body);
        } catch {
            return null;
        }
    };

    let lookahead: Promise<Record<string, unknown> | null> | null = null;

    for (let page = 1; page <= maxPages; page += 1) {
        if (!ctx.state.canContinue() || !state.canContinue() || forCompany >= input.maxReviewsPerCompany) break;

        const currentPage = lookahead ?? fetchPage(page);
        lookahead = null;

        const pageProps = await currentPage;
        if (!pageProps) break;

        if (companyId === null) {
            const unit = companyUnitFromPage(pageProps);
            companyId = unit ? str(unit.id) : null;
            companyName = unit ? str(unit.displayName) : null;
        }

        const reviews: ReviewRecord[] = parseReviewPage(pageProps, {
            companyId,
            companyName,
            companyDomain: domain,
            companyUrl: profileUrl(domain),
        });
        if (!reviews.length) break;

        // Start the next page now so its latency hides behind the pushes below.
        if (
            reviews.length >= REVIEWS_PAGE_SIZE &&
            page < maxPages &&
            forCompany + reviews.length < input.maxReviewsPerCompany
        ) {
            lookahead = fetchPage(page + 1);
        }

        for (const review of reviews) {
            if (!ctx.state.canContinue() || !state.canContinue() || forCompany >= input.maxReviewsPerCompany) break;
            const key = review.reviewId ?? `${review.author ?? ''}|${review.date ?? ''}|${review.title ?? ''}`;
            if (seen.has(key)) continue;
            seen.add(key);

            const slot = state.claimSlot(`${domain}|${key}`);
            if (slot === 'stop') break;
            if (slot === 'dup') continue;

            const canContinue = await ctx.pushData(review as DatasetRecord);
            forCompany += 1;
            if (!canContinue) break;
        }

        if (reviews.length < REVIEWS_PAGE_SIZE) break;
    }

    ctx.log.info(
        forCompany > 0
            ? `Reviews for ${companyName ?? domain}: ${forCompany}`
            : `No reviews available for ${domain}.`,
    );
    return forCompany;
}

export async function runReviews(
    input: NormalizedInput,
    client: TrustpilotClient,
    ctx: FeatureContext,
): Promise<number> {
    const state = new RunState(input.maxItems);
    const urls = input.reviewUrls.filter(Boolean);
    if (!urls.length) return 0;

    const perCompany = await mapWithConcurrency(urls, input.concurrency, async (url) => {
        if (!ctx.state.canContinue() || !state.canContinue()) return 0;
        return collectForCompany(url, input, client, ctx, state);
    });

    return perCompany.reduce((total, count) => total + count, 0);
}
