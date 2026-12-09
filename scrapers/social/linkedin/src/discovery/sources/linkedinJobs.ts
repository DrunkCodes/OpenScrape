import type { LinkedInClient } from '../../utils/linkedinClient.js';
import { parseJobSearchCards } from '../../parsers/job.js';
import { parseCompanyHandle } from '../../utils/fields.js';
import { normalizeLinkedInUrl } from '../extract.js';
import { LogMessages } from '../../utils/actorLog.js';
import { expandJobKeywords, maxJobPaginationOffset } from '../jobQueryPlanner.js';

const GUEST_SEARCH_URL = 'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search';
const PAGE_SIZE = 10;

export interface JobsDiscoveryContext {
    client: LinkedInClient;
    location?: string;
    industry?: string;
    log?: (message: string) => void;
}

/**
 * Discover companies via LinkedIn's keyless jobs API — paginated for volume.
 */
export async function discoverCompaniesViaJobs(
    ctx: JobsDiscoveryContext,
    query: string,
    limit: number,
): Promise<string[]> {
    const handles = new Set<string>();
    const keywordVariants = expandJobKeywords(query, { location: ctx.location }, limit);
    const maxOffset = maxJobPaginationOffset(limit);

    try {
        for (const kw of keywordVariants) {
            if (handles.size >= limit) break;
            for (let start = 0; start < maxOffset && handles.size < limit; start += PAGE_SIZE) {
                const html = await ctx.client.guestRequest(GUEST_SEARCH_URL, {
                    searchParams: {
                        keywords: [kw, ctx.industry].filter(Boolean).join(' ') || undefined,
                        location: ctx.location || undefined,
                        start,
                    },
                });
                const cards = parseJobSearchCards(html);
                if (!cards.length) break;
                for (const card of cards) {
                    if (handles.size >= limit) break;
                    if (card.companyUrl) {
                        const handle = parseCompanyHandle(card.companyUrl);
                        if (handle) {
                            const url = normalizeLinkedInUrl(`https://www.linkedin.com/company/${handle}`, 'company');
                            if (url) handles.add(url);
                        }
                    }
                }
            }
        }
        ctx.log?.(LogMessages.companyDiscovery(query, handles.size));
    } catch (error) {
        ctx.log?.(`Company search failed: ${(error as Error).message}`);
    }
    return [...handles].slice(0, limit);
}
