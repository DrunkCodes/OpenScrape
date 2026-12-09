import { RealtorClient } from '../utils/client.js';
import { parseAgentSearchResults } from '../parsers/agentSearch.js';
import { parseAgentDetail } from '../parsers/agentDetail.js';
import { extractEmailFromHtml } from '../utils/emailExtractor.js';
import type { AgentSearchInput, AgentDetailInput, RunContext } from '../types.js';

const BASE_URL = 'https://www.realtor.com';

function buildAgentSearchUrl(input: AgentSearchInput): string {
    const location = input.location || '';
    const zipCode = input.zipCode || '';
    const name = input.name || '';

    if (name) {
        return `${BASE_URL}/realestateagents/${encodeURIComponent(name)}`;
    }
    if (zipCode) {
        return `${BASE_URL}/realestateagents/zip_${zipCode}`;
    }
    const formatted = location
        .replace(/,\s*/g, '_')
        .replace(/\s+/g, '-')
        .replace(/[^a-zA-Z0-9_-]/g, '');
    return `${BASE_URL}/realestateagents/${formatted}`;
}

export async function runAgentSearch(
    input: AgentSearchInput,
    client: RealtorClient,
    ctx: RunContext,
    maxResults: number,
): Promise<void> {
    let page = input.page || 1;
    let hasMore = true;
    let totalResults = 0;

    ctx.log.info(`Starting agent search for: ${input.location || input.zipCode || input.name || 'unknown'}`);

    while (totalResults < maxResults && hasMore) {
        const url = buildAgentSearchUrl(input);
        const searchParams: Record<string, string | number> = { pg: page };
        if (input.perPage) searchParams.np = input.perPage;

        try {
            const html = await client.fetchHtml(url, { searchParams });
            const results = parseAgentSearchResults(html);

            if (results.length === 0) {
                ctx.log.info(`No agent results on page ${page} — stopping`);
                hasMore = false;
                break;
            }

            for (const result of results) {
                if (totalResults >= maxResults) break;

                // Enrich with website and email if agent has a profile URL
                if (result.url) {
                    try {
                        const detailHtml = await client.fetchHtml(result.url);
                        const detail = parseAgentDetail(detailHtml, result.url);
                        if (detail) {
                            if (detail.email) result.email = detail.email;
                            if (detail.website) result.website = detail.website;
                            if (detail.licenseNumber) result.licenseNumber = detail.licenseNumber;
                            if (detail.socialMedia) result.socialMedia = detail.socialMedia;
                        }

                        // Also try to extract email from the page
                        const email = extractEmailFromHtml(detailHtml);
                        if (email && !result.email) {
                            result.email = email;
                        }
                    } catch {
                        // Best effort
                    }
                }

                await ctx.pushData(result as unknown as Record<string, unknown>, result.agentId);
                totalResults++;
            }

            ctx.log.info(`Page ${page}: ${results.length} agents (total: ${totalResults})`);
            page += 1;

            if (totalResults < maxResults) {
                await new Promise((r) => setTimeout(r, 1000 + Math.random() * 1000));
            }
        } catch (err: any) {
            ctx.log.error(`Agent search failed on page ${page}: ${err.message}`);
            if (totalResults === 0) {
                ctx.log.warning(
                    'Realtor.com is blocking automated traffic (Kasada bot wall). Residential proxies alone often fail; try again later or use desktop with a clean IP.',
                );
            }
            break;
        }
    }

    ctx.log.info(`Agent search complete: ${totalResults} results`);
}

export async function runAgentDetails(
    input: AgentDetailInput,
    client: RealtorClient,
    ctx: RunContext,
): Promise<void> {
    const urls: string[] = [];
    if (input.url) {
        urls.push(input.url);
    } else if (input.agentId) {
        urls.push(`${BASE_URL}/realestateagents/${input.agentId}`);
    }

    ctx.log.info(`Fetching ${urls.length} agent detail(s)`);

    for (const url of urls) {
        try {
            const { html } = await client.fetchPageData(url);
            const detail = parseAgentDetail(html, url);
            if (detail) {
                await ctx.pushData(detail as unknown as Record<string, unknown>, detail.agentId);
                ctx.log.info(`Parsed agent: ${detail.name}`);
            } else {
                ctx.log.warning(`Could not parse agent: ${url}`);
            }
        } catch (err: any) {
            ctx.log.error(`Failed to fetch agent ${url}: ${err.message}`);
        }

        if (urls.length > 1) {
            await new Promise((r) => setTimeout(r, 1000 + Math.random() * 500));
        }
    }

    ctx.log.info(`Agent details complete: ${urls.length} URL(s) processed`);
}