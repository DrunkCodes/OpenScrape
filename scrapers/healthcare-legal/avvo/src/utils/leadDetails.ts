// ============================================================================
// Lead Details - Enrich lawyers with contact info (never filters results)
//
// Speed model (same as the Google Maps actor): enrichment runs in parallel
// batches with a fixed concurrency limit instead of one-at-a-time with
// artificial pauses. Blocks are handled by session rotation + retry, not by
// sleeping. Safe at 512 MB default memory.
//
// The client additionally paces every visit on the shared browsing identity,
// so parallelism here overlaps waiting time without ever turning into a burst.
// ============================================================================

import type { HttpClient } from './client.js';
import { parseProfilePage } from '../parsers/profile.js';
import type { LawyerRecord, LeadDetailsStatus } from '../types.js';
import { crawlSiteForContacts, mapWithConcurrency, normalizeWebsiteUrl } from './emailHunt.js';

/**
 * Parallel profile enrichments. Kept at 3: the pipeline overlaps work, the
 * client's pacing controls the pace, and a calmer request rate survives far
 * more reliably than a faster one that draws challenges.
 */
export const LEAD_DETAILS_CONCURRENCY = 3;

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Scan a firm's own website for emails and social profiles. Best-effort and
 * bounded — never fatal, never filtered on.
 */
async function crawlFirmWebsite(client: HttpClient, lawyer: LawyerRecord): Promise<Partial<LawyerRecord>> {
    const website = lawyer.website || lawyer.firmUrl;
    if (!website || lawyer.email) return {};

    const normalized = normalizeWebsiteUrl(website);
    if (!normalized) return {};

    try {
        const site = await crawlSiteForContacts((url) => client.fetchWebsiteHtml(url), normalized, {
            maxCandidates: 5,
            concurrency: 4,
        });
        if (site.emails.length || site.socials.length) {
            return {
                email: lawyer.email || site.emails[0] || undefined,
                socials: site.socials.length ? site.socials : undefined,
            };
        }
    } catch {
        /* best-effort enrichment */
    }
    return {};
}

/**
 * Derive an outcome-only status for lead details on a row. Describes *what*
 * was found, never *how*.
 */
export function describeLeadDetails(row: LawyerRecord): LeadDetailsStatus {
    const hasContact = Boolean(row.phone || row.email);
    const hasWeb = Boolean(row.website || row.firmUrl);

    if (hasContact && hasWeb) return { status: 'complete' };
    if (hasContact || hasWeb) {
        return {
            status: 'partial',
            reason: !hasContact ? 'No direct contact details were published for this lawyer.' : undefined,
        };
    }
    return { status: 'none', reason: 'No lead details were published for this lawyer.' };
}

export interface LeadDetailsResult {
    enriched: LawyerRecord[];
    totalEnriched: number;
    totalUnavailable: number;
    phoneFound: number;
    websiteFound: number;
    emailFound: number;
}

/**
 * Enrich a batch of lawyers with profile details and firm-site contacts.
 *
 * Runs `LEAD_DETAILS_CONCURRENCY` enrichments in parallel and streams each
 * finished row through `onRecord` the moment it completes. Every input lawyer
 * comes back in the output — enrichment is additive only, never a filter.
 */
export async function enrichWithLeadDetails(
    lawyers: LawyerRecord[],
    client: HttpClient,
    options: { crawlFirmSites: boolean; onRecord?: (row: LawyerRecord) => Promise<void> },
): Promise<LeadDetailsResult> {
    const enriched: LawyerRecord[] = [];
    let totalEnriched = 0;
    let totalUnavailable = 0;
    let phoneFound = 0;
    let websiteFound = 0;
    let emailFound = 0;

    await mapWithConcurrency(lawyers, LEAD_DETAILS_CONCURRENCY, async (lawyer) => {
        let row = lawyer;

        if (lawyer.profileUrl) {
            try {
                const result = await client.fetchWithRetry(lawyer.profileUrl, {
                    maxRetries: 2,
                    timeout: 20_000,
                });

                if (result.statusCode === 200 && result.body.length > 2000) {
                    const details = parseProfilePage(
                        result.body,
                        lawyer.profileUrl,
                        lawyer.searchPracticeArea || '',
                        lawyer.searchLocation || '',
                        lawyer,
                    );

                    row = { ...lawyer, ...details, enriched: true } as LawyerRecord;

                    if (options.crawlFirmSites) {
                        const extras = await crawlFirmWebsite(client, row);
                        row = { ...row, ...extras } as LawyerRecord;
                    }
                } else {
                    // Profile unavailable — keep the listing-row data, outcome noted
                    row = {
                        ...lawyer,
                        leadDetails: {
                            status: 'partial' as const,
                            reason: 'Extra details were unavailable for this lawyer at collection time.',
                        },
                    };
                }
            } catch {
                row = {
                    ...lawyer,
                    leadDetails: {
                        status: 'partial' as const,
                        reason: 'Extra details were unavailable for this lawyer at collection time.',
                    },
                };
            }
        }

        if (!row.leadDetails) row = { ...row, leadDetails: describeLeadDetails(row) };

        if (row.enriched) totalEnriched += 1;
        else totalUnavailable += 1;
        if (row.phone) phoneFound += 1;
        if (row.website) websiteFound += 1;
        if (row.email) emailFound += 1;

        enriched.push(row);
        if (options.onRecord) {
            await options.onRecord(row);
        }
    });

    // rare race-guard: mapWithConcurrency keeps order deterministic, but a tiny
    // settle delay keeps downstream logs tidy when the last worker finishes.
    await sleep(0);

    return { enriched, totalEnriched, totalUnavailable, phoneFound, websiteFound, emailFound };
}
