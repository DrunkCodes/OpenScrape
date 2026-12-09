import type { NormalizedInput, RunContext } from '../types.js';
import type { LinkedInClient } from '../utils/linkedinClient.js';
import type { SerpClient } from '../utils/serp.js';
import { parseProfileHandle } from '../utils/fields.js';
import { applyProfileEnrichment } from '../utils/enrich.js';
import { fetchProfile } from './profiles.js';

/** Keyword people search — find profiles and collect full data. */
export async function runPeopleSearch(
    input: NormalizedInput,
    client: LinkedInClient,
    serp: SerpClient,
    ctx: RunContext,
): Promise<void> {
    if (!input.keywords.length) {
        ctx.log.warning('No keywords provided — skipping search');
        return;
    }

    let total = 0;

    for (const query of input.keywords) {
        if (total >= input.maxItems) break;
        const locationSuffix = input.location ? ` @ ${input.location}` : '';
        ctx.log.info(`Searching: "${query}"${locationSuffix}`);
        const discoverLimit = Math.min(input.profilesPerQuery, input.maxItems - total);
        let discovered = 0;
        let pushedForQuery = 0;

        await serp.discoverDetailed(query, 'in', discoverLimit, {
            peopleFilters: {
                location: input.location,
                title: input.title,
                currentCompany: input.currentCompany,
                pastCompany: input.pastCompany,
                industry: input.industry,
                school: input.school,
            },
            onUrl: async (url) => {
                if (total >= input.maxItems || pushedForQuery >= discoverLimit) return false;
                discovered += 1;

                const handle = parseProfileHandle(url);
                if (!handle) return true;
                const record = await fetchProfile(handle, client, ctx, {
                    includeRaw: input.includeRaw,
                    searchQuery: query,
                });
                if (record) {
                    await applyProfileEnrichment(record, input, client, ctx);
                    await ctx.pushData(record);
                    pushedForQuery += 1;
                    total += 1;
                }

                if (total >= input.maxItems || pushedForQuery >= discoverLimit) return false;
                return true;
            },
        });

        ctx.log.info(`"${query}": ${pushedForQuery} profile(s) collected`);
    }

    ctx.log.info(`Done: ${total} profile(s) collected`);
}