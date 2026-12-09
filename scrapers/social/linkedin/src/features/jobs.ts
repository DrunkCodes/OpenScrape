import type { JobExperienceLevel, JobRemote, JobType, NormalizedInput, RunContext } from '../types.js';
import type { LinkedInClient } from '../utils/linkedinClient.js';
import { LinkedInApiError } from '../utils/linkedinClient.js';
import { jobFromCard, parseJobDetail, parseJobSearchCards } from '../parsers/job.js';
import { expandJobKeywords, maxJobPaginationOffset } from '../discovery/jobQueryPlanner.js';

const GUEST_SEARCH_URL = 'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search';
const GUEST_DETAIL_URL = 'https://www.linkedin.com/jobs-guest/jobs/api/jobPosting';
const PAGE_SIZE = 10;

const EXPERIENCE_MAP: Record<JobExperienceLevel, string> = {
    internship: '1',
    entry: '2',
    associate: '3',
    mid_senior: '4',
    director: '5',
    executive: '6',
};
const TYPE_MAP: Record<JobType, string> = {
    full_time: 'F',
    part_time: 'P',
    contract: 'C',
    temporary: 'T',
    internship: 'I',
    volunteer: 'V',
};
const REMOTE_MAP: Record<JobRemote, string> = {
    onsite: '1',
    remote: '2',
    hybrid: '3',
};
const DATE_MAP: Record<string, string | undefined> = {
    any: undefined,
    month: 'r2592000',
    week: 'r604800',
    day: 'r86400',
};

function joinFilter<T extends string>(values: T[], map: Record<T, string>): string | undefined {
    const mapped = values.map((v) => map[v]).filter(Boolean);
    return mapped.length ? mapped.join(',') : undefined;
}

export async function runJobs(input: NormalizedInput, client: LinkedInClient, ctx: RunContext): Promise<void> {
    const queries = input.jobKeywords.length ? input.jobKeywords : [''];
    let total = 0;

    for (const query of queries) {
        const target = input.jobsPerQuery;
        ctx.log.info(`Jobs: "${query || '(no keyword)'}" in "${input.jobLocation}" (target ${target})`);

        const keywordVariants = expandJobKeywords(
            query,
            { title: input.jobTitle, company: input.jobCompany, location: input.jobLocation },
            target,
        );

        const seen = new Set<string>();
        let pushedForQuery = 0;
        const maxOffset = maxJobPaginationOffset(target);

        for (const kw of keywordVariants) {
            if (pushedForQuery >= target) break;

            for (let start = 0; pushedForQuery < target && start < maxOffset; start += PAGE_SIZE) {
                let html: string;
                try {
                    html = await client.guestRequest(GUEST_SEARCH_URL, {
                        searchParams: {
                            keywords: kw || undefined,
                            location: input.jobLocation || undefined,
                            f_E: joinFilter(input.jobExperienceLevels, EXPERIENCE_MAP),
                            f_JT: joinFilter(input.jobTypes, TYPE_MAP),
                            f_WT: joinFilter(input.jobRemote, REMOTE_MAP),
                            f_TPR: DATE_MAP[input.jobDatePosted],
                            sortBy: input.jobSort === 'date' ? 'DD' : 'R',
                            start,
                        },
                    });
                } catch (error) {
                    ctx.log.warning(`Jobs page start=${start} failed: ${(error as Error).message}`);
                    break;
                }

                const cards = parseJobSearchCards(html).filter((c) => !seen.has(c.jobId));
                if (!cards.length) break;

                for (const card of cards) {
                    if (pushedForQuery >= target) break;
                    seen.add(card.jobId);
                    const position = pushedForQuery + 1;

                    if (input.fetchJobDetails) {
                        try {
                            const detailHtml = await client.guestRequest(`${GUEST_DETAIL_URL}/${card.jobId}`);
                            const record = parseJobDetail(detailHtml, card, {
                                includeRaw: input.includeRaw,
                                searchQuery: query || null,
                                position,
                            });
                            await ctx.pushData(record);
                        } catch (error) {
                            if (error instanceof LinkedInApiError && error.statusCode === 404) {
                                ctx.log.warning(`Job ${card.jobId} detail expired (404) — using card summary`);
                            } else {
                                ctx.log.warning(`Job ${card.jobId} detail failed: ${(error as Error).message}`);
                            }
                            await ctx.pushData(jobFromCard(card, { searchQuery: query || null, position }));
                        }
                    } else {
                        await ctx.pushData(jobFromCard(card, { searchQuery: query || null, position }));
                    }
                    pushedForQuery += 1;
                }
            }
        }

        total += pushedForQuery;
        ctx.log.info(`Jobs "${query || '(no keyword)'}": pushed ${pushedForQuery} job(s)`);
    }

    ctx.log.info(`Jobs total: ${total} record(s)`);
}
