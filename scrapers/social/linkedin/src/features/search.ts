import type { JobDatePosted, JobSort, NormalizedInput, PostRecord, RunContext, SearchEntity } from '../types.js';
import type { LinkedInClient } from '../utils/linkedinClient.js';
import type { SerpClient } from '../utils/serp.js';
import type { LinkedInKind } from '../discovery/extract.js';
import { fetchProfile } from './profiles.js';
import { fetchCompany } from './companies.js';
import { parseProfileHandle, parseCompanyHandle } from '../utils/fields.js';
import { applyProfileEnrichment, applyCompanyEnrichment } from '../utils/enrich.js';
import { parsePublicPost } from '../parsers/post.js';
import { normalizePostUrl } from '../discovery/extract.js';

export interface EntitySearchOptions {
    entity: SearchEntity;
    queries: string[];
    perQuery: number;
    location?: string;
    discoverOnly?: boolean;
    postDatePosted?: JobDatePosted;
    postSort?: JobSort;
}

function entityToKind(entity: SearchEntity): LinkedInKind {
    return entity === 'people' ? 'in' : entity === 'companies' ? 'company' : 'posts';
}

function postMatchesDateWindow(record: PostRecord, window: JobDatePosted): boolean {
    if (window === 'any' || !record.createdAtISO) return true;
    const created = new Date(record.createdAtISO).getTime();
    if (Number.isNaN(created)) return true;
    const dayMs = 86_400_000;
    const maxAge =
        window === 'day' ? dayMs : window === 'week' ? 7 * dayMs : 30 * dayMs;
    return created >= Date.now() - maxAge;
}

/**
 * Keyword discovery + hydration for people, companies, or posts.
 */
export async function runEntitySearch(
    options: EntitySearchOptions,
    input: NormalizedInput,
    client: LinkedInClient,
    serp: SerpClient,
    ctx: RunContext,
): Promise<void> {
    if (!options.queries.length) {
        ctx.log.warning(`${options.entity} keyword search enabled but no queries — skipping`);
        return;
    }

    const entity = options.entity;
    const kind = entityToKind(entity);
    let total = 0;

    const baseDiscoverOptions = {
        peopleFilters:
            entity === 'people'
                ? {
                      location: options.location ?? input.profileLocation,
                      title: input.profileTitle,
                      currentCompany: input.profileCurrentCompany,
                      pastCompany: input.profilePastCompany,
                      industry: input.profileIndustry,
                      school: input.profileSchool,
                  }
                : undefined,
        companyFilters:
            entity === 'companies'
                ? {
                      location: options.location ?? input.companyLocation,
                      industry: input.companyIndustry,
                      companySize: input.companySize,
                      headquarters: input.companyHeadquarters,
                  }
                : undefined,
        postsFilters:
            entity === 'posts'
                ? {
                      location: options.location ?? input.postLocation,
                      author: input.postAuthor,
                      company: input.postCompany,
                      topic: input.postTopic,
                      datePosted: options.postDatePosted ?? input.postDatePosted,
                      sort: options.postSort ?? input.postSort,
                  }
                : undefined,
    };

    for (const query of options.queries) {
        if (total >= input.maxItems) break;
        const locationSuffix =
            (options.location ?? input.profileLocation ?? input.companyLocation ?? input.postLocation)
                ? ` @ ${options.location ?? input.profileLocation ?? input.companyLocation ?? input.postLocation}`
                : '';
        ctx.log.info(`Search (${entity}): "${query}"${locationSuffix}`);
        const discoverLimit = Math.min(options.perQuery, input.maxItems - total);
        let discovered = 0;
        let pushedForQuery = 0;

        const result = await serp.discoverDetailed(query, kind, discoverLimit, {
            ...baseDiscoverOptions,
            onUrl: async (url) => {
                if (total >= input.maxItems || pushedForQuery >= discoverLimit) return false;
                discovered += 1;

                if (options.discoverOnly) return true;

                if (entity === 'people') {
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
                } else if (entity === 'companies') {
                    const handle = parseCompanyHandle(url);
                    if (!handle) return true;
                    const record = await fetchCompany(handle, client, ctx, {
                        includeRaw: input.includeRaw,
                        searchQuery: query,
                    });
                    if (record) {
                        await applyCompanyEnrichment(record, input, client, ctx);
                        await ctx.pushData(record);
                        pushedForQuery += 1;
                        total += 1;
                    }
                } else {
                    const permalink = normalizePostUrl(url) ?? url.split('?')[0];
                    try {
                        const html = await client.fetchPublicHtml(permalink);
                        const record = parsePublicPost(html, permalink, {
                            includeRaw: input.includeRaw,
                            includeComments: input.includeComments,
                        });
                        if (
                            record
                            && postMatchesDateWindow(record, options.postDatePosted ?? input.postDatePosted)
                        ) {
                            await ctx.pushData(record);
                            pushedForQuery += 1;
                            total += 1;
                        }
                    } catch (error) {
                        ctx.log.warning(`Post ${permalink} failed: ${(error as Error).message}`);
                    }
                }

                if (total >= input.maxItems || pushedForQuery >= discoverLimit) return false;
                return true;
            },
        });

        const count = result.count || discovered;
        if (options.discoverOnly) {
            total += count;
            ctx.log.info(`Search "${query}": ${count} result(s) found`);
        } else {
            ctx.log.info(`Search "${query}": ${pushedForQuery} record(s) saved (${count} discovered)`);
        }
    }

    ctx.log.info(`Search (${entity}) total: ${total} record(s)`);
}