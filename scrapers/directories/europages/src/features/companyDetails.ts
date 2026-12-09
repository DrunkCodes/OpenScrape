/**
 * Company profiles — a complete record for every company link or id the user
 * asks for. Every requested company produces exactly one row, whether or not
 * data could be read for it, so output counts stay predictable.
 */
import type { CompanyProfile } from '../utils/parse.js';
import type { NormalizedInput, RunContext } from '../types.js';
import type { EuropagesClient } from '../utils/europagesClient.js';
import { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { applyWebsiteContacts, buildCompanyDetailsRecord } from '../utils/mapping.js';
import { loadWebsiteContacts } from '../utils/profileLoader.js';
import { companyIdentityMatches, extractCompanyId, toCompanyUrl } from '../utils/slugs.js';

/** A not-found placeholder keeps the row count predictable. */
function emptyProfile(url: string): CompanyProfile {
    return {
        name: 'Unknown',
        companyId: extractCompanyId(url),
        companyUrl: url,
        resolvedUrl: null,
        country: null,
        countryCode: null,
        city: null,
        street: null,
        postalCode: null,
        geo: null,
        phone: null,
        phones: [],
        website: null,
        socials: {},
        supplierTypes: [],
        distributionArea: null,
        foundingYear: null,
        employeeCount: null,
        categories: [],
        products: [],
        productCount: null,
        description: null,
        logoUrl: null,
        imageUrl: null,
    };
}

export async function runCompanyDetailsFeature(
    input: NormalizedInput,
    client: EuropagesClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const targets = [...input.companyUrls, ...input.companyIds];
    if (!targets.length) {
        ctx.log.warning(LogMessages.detailsMissing('—'));
        return;
    }

    ctx.log.info(LogMessages.detailsStart(targets.length));

    for (const raw of targets) {
        if (!(await state.canContinue(maxItems))) return;

        const resolved = toCompanyUrl(raw);
        if (!resolved) {
            // Invalid targets never consume a row slot.
            ctx.log.warning(LogMessages.detailsInvalid(raw));
            continue;
        }

        const identity = extractCompanyId(resolved) ?? resolved;
        try {
            const res = await client.fetchHtml(resolved);
            const finalUrl = res.finalUrl || resolved;

            let profile: CompanyProfile | null = null;
            if (res.ok && res.body) {
                const { readCompanyPage } = await import('../utils/parse.js');
                profile = readCompanyPage(res.body, finalUrl);
                // A missing link can still answer with a fallback page for some
                // other company — never attribute another company's details to
                // the one that was asked for.
                if (profile.name === 'Unknown' || !companyIdentityMatches(resolved, profile.resolvedUrl)) {
                    ctx.log.warning(LogMessages.detailsMissing(raw));
                    profile = null;
                }
            } else {
                ctx.log.warning(LogMessages.detailsMissing(raw));
            }

            const record = buildCompanyDetailsRecord(raw, profile ?? emptyProfile(finalUrl), input.maxProductsPerCompany, finalUrl);

            if (input.enableLeadDetails && record.website && record.emails.length === 0) {
                applyWebsiteContacts(record, await loadWebsiteContacts(client, record.website));
            }

            if (!(await ctx.pushData(record, `company-details:${identity}`))) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(raw));
        }
    }

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
