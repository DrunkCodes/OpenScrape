import type { CompanyRecord, NormalizedInput, RunContext } from '../types.js';
import type { LinkedInClient } from '../utils/linkedinClient.js';
import type { SerpClient } from '../utils/serp.js';
import { parseCompanyHandle } from '../utils/fields.js';
import { parsePublicCompany, parseVoyagerCompany } from '../parsers/company.js';
import { applyCompanyEnrichment } from '../utils/enrich.js';
import { LogMessages } from '../utils/actorLog.js';
import { runEntitySearch } from './search.js';

export async function fetchCompany(
    handle: string,
    client: LinkedInClient,
    ctx: RunContext,
    options: { includeRaw: boolean; searchQuery?: string | null },
): Promise<CompanyRecord | null> {
    const companyUrl = `https://www.linkedin.com/company/${encodeURIComponent(handle)}`;

    try {
        const html = await client.fetchPublicHtml(companyUrl);
        const record = parsePublicCompany(html, companyUrl, options);
        if (record) return record;
        ctx.log.warning(LogMessages.companyLimited(handle));
    } catch {
        ctx.log.warning(LogMessages.companyFailed(handle));
    }

    if (client.isAuthenticated) {
        try {
            const data = await client.voyagerRequest<Record<string, unknown>>('/organization/companies', {
                searchParams: { q: 'universalName', universalName: handle },
            });
            const elements = (data['elements'] as Record<string, unknown>[]) ?? [];
            if (elements.length) {
                ctx.log.info(LogMessages.companyExtended(handle));
                return parseVoyagerCompany(elements[0], companyUrl, options);
            }
        } catch {
            ctx.log.warning(LogMessages.companyFailed(handle));
        }
    }
    return null;
}

export async function runCompanies(
    input: NormalizedInput,
    client: LinkedInClient,
    serp: SerpClient,
    ctx: RunContext,
): Promise<void> {
    if (input.companySearchMode === 'keyword') {
        await runEntitySearch(
            {
                entity: 'companies',
                queries: input.companyKeywords,
                perQuery: input.companiesPerQuery,
                location: input.companyLocation,
            },
            input,
            client,
            serp,
            ctx,
        );
        return;
    }

    const handles = input.companyUrls.map(parseCompanyHandle).filter(Boolean) as string[];
    if (!handles.length) {
        ctx.log.warning('Companies enabled but no valid company URLs/names — skipping');
        return;
    }

    let pushed = 0;
    for (const handle of handles) {
        if (pushed >= input.maxItems) break;
        ctx.log.info(`Company: ${handle}`);
        const record = await fetchCompany(handle, client, ctx, { includeRaw: input.includeRaw });
        if (record) {
            await applyCompanyEnrichment(record, input, client, ctx);
            await ctx.pushData(record);
            pushed += 1;
        }
    }
    ctx.log.info(`Companies total: ${pushed} record(s)`);
}