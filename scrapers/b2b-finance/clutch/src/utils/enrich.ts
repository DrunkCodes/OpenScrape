/**
 * Enrichment orchestrator: fills a company row in place with its full profile,
 * its published client reviews, and its website contact details. Rows are never
 * dropped or filtered — fields are only added.
 *
 * Speed rules: the profile page IS the first review page, so details and the
 * first slice of reviews always cost a single fetch. The website pass needs the
 * company's own website, so it runs alongside the profile fetch once a website
 * is already known, and after it otherwise.
 */

import type { CompanyRecord, NormalizedInput, ReviewRecord } from '../types.js';
import type { ClutchClient } from './clutchClient.js';
import { capReviews } from './mapping.js';
import { mergeRecord, nextReviewPage, parseCompanyProfile, parseReviews } from './parse.js';
import { withPage } from './urls.js';
import { applyLeadDetails } from './leadDetails.js';
import { mapWithConcurrency } from './concurrency.js';

/** Reviews the profile lists on its first page (and therefore one fetch deep). */
const REVIEWS_PER_PAGE = 10;
/** Hard ceiling on review pages one company may cost, on top of the first. */
const MAX_EXTRA_REVIEW_PAGES = 20;

/** The full company profile — and, when wanted, the first page of reviews. */
async function withProfile(
    client: ClutchClient,
    rec: CompanyRecord,
    wantsDetails: boolean,
    wantsReviews: boolean,
): Promise<CompanyRecord> {
    try {
        const { body, status } = await client.fetchHtml(rec.profileUrl);
        if (status !== 200 || !body) return { ...rec, detailsFetched: false };

        const patch = wantsDetails ? parseCompanyProfile(body) : {};
        let merged = mergeRecord(rec, patch);
        if (wantsDetails) merged.detailsFetched = true;

        if (wantsReviews) {
            const reviews = await collectReviews(client, merged, body);
            merged = mergeRecord(merged, { reviews });
            merged.reviewsFetched = true;
        }

        return merged;
    } catch {
        return { ...rec, detailsFetched: false };
    }
}

/**
 * Reviews for one company.
 *
 * `firstPageHtml` is reused instead of refetching: the profile page already
 * carries the newest reviews, so only the deeper pages cost a fetch.
 */
async function collectReviews(
    client: ClutchClient,
    rec: CompanyRecord,
    firstPageHtml: string,
): Promise<ReviewRecord[]> {
    const limit = Math.max(1, rec.reviewsTarget ?? 10);
    let collected = parseReviews(firstPageHtml);
    if (collected.length >= limit) return capReviews(collected, limit);

    let page = 1;
    let html = firstPageHtml;
    while (collected.length < limit) {
        const next = nextReviewPage(html, page);
        if (!next || page >= MAX_EXTRA_REVIEW_PAGES) break;
        page = next;
        try {
            const { body, status } = await client.fetchHtml(withPage(rec.profileUrl, page));
            if (status !== 200 || !body) break;
            const next = parseReviews(body);
            if (!next.length) break;
            collected = collected.concat(next);
            html = body;
        } catch {
            break;
        }
    }

    return capReviews(collected, limit);
}

/** Enrich one row in place with the enabled passes. */
export async function enrichCompany(
    client: ClutchClient,
    rec: CompanyRecord,
    input: NormalizedInput,
): Promise<CompanyRecord> {
    const wantsDetails = input.enableCompanyDetails;
    const wantsReviews = input.enableReviews;
    const wantsLead = input.enableLeadDetails;
    if (!wantsDetails && !wantsReviews && !wantsLead) return rec;

    let row: CompanyRecord = { ...rec, reviewsTarget: input.reviewsPerCompany };

    if (wantsDetails || wantsReviews) {
        if (wantsLead && row.website) {
            // The website pass never needed the profile page, so run both at once.
            const [profiled, lead] = await Promise.all([
                withProfile(client, row, wantsDetails, wantsReviews),
                applyLeadDetails(client, row),
            ]);
            row = mergeRecord(profiled, pickLeadFields(lead.record));
            return row;
        }
        row = await withProfile(client, row, wantsDetails, wantsReviews);
        if (wantsLead) {
            row = (await applyLeadDetails(client, row)).record;
        }
        return row;
    }

    // Lead details only — no profile fetch at all.
    return (await applyLeadDetails(client, row)).record;
}

/** The contact fields the website pass contributes, for merging onto a row. */
function pickLeadFields(lead: CompanyRecord): Partial<CompanyRecord> {
    return {
        email: lead.email,
        emails: lead.emails,
        socials: lead.socials,
        instagram: lead.instagram,
        facebook: lead.facebook,
        linkedin: lead.linkedin,
        twitter: lead.twitter,
        youtube: lead.youtube,
        leadDetails: lead.leadDetails,
    };
}

/** Map rows through enrichment with bounded concurrency, preserving order. */
export async function enrichAll(
    client: ClutchClient,
    rows: CompanyRecord[],
    input: NormalizedInput,
    concurrency: number,
    onSkip?: (name: string) => void,
): Promise<CompanyRecord[]> {
    return mapWithConcurrency(rows, concurrency, async (rec) => {
        if (client.isHardBlocked()) {
            onSkip?.(rec.name);
            return rec;
        }
        try {
            return await enrichCompany(client, rec, input);
        } catch {
            onSkip?.(rec.name);
            return rec;
        }
    });
}

export { REVIEWS_PER_PAGE };
