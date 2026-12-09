/**
 * Company Search — the primary discovery feature.
 *
 * Every way of finding companies (industry keyword, ready-made sector,
 * company name, or an industry code typed by hand) has already been resolved
 * into a concrete search plan, so this feature is deliberately simple: run each
 * search, stream each company the moment it is discovered, and enrich in place
 * when the user asked for more detail. Nothing is ever filtered out.
 */

import type { CompanySearchRecord, NormalizedInput, RunContext, SearchPlanItem } from '../types.js';
import type { CompaniesHouseClient, CompanyCard } from '../utils/companiesHouseClient.js';
import {
    looksLikeCompanyNumber,
    companyNumberFromInput,
    mapProfileAsSearchCard,
    mapSearchCard,
    mergeLeadDetailsIntoSearch,
    mergeProfileIntoSearch,
} from '../utils/mapping.js';
import { loadCompanyProfile, loadLeadDetails } from '../utils/companyEnrichment.js';
import { lookupSicCode } from '../utils/industryLookup.js';
import {
    DETAIL_CONCURRENCY,
    KEYWORD_CONCURRENCY,
    jitterPause,
    mapWithConcurrency,
} from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

/** Stable relevance order: direct name matches first, previous-name matches after. */
function rankByKeyword(cards: CompanyCard[], keyword: string): CompanyCard[] {
    const needle = keyword.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!needle) return cards;

    const direct: CompanyCard[] = [];
    const related: CompanyCard[] = [];
    for (const card of cards) {
        const name = (card.company_name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
        (name.includes(needle) ? direct : related).push(card);
    }
    return [...direct, ...related];
}

export async function runCompanySearch(
    input: NormalizedInput,
    client: CompaniesHouseClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const plan = input.searchPlan ?? [];
    const entries = (input.searchKeywords ?? []).map((value) => String(value).trim()).filter(Boolean);
    const numberEntries = entries.filter((entry) => looksLikeCompanyNumber(entry));

    if (!plan.length && !numberEntries.length) {
        ctx.log.warning(LogMessages.searchSkipNoKeywords);
        return;
    }

    const startingTotal = await state.getTotalPushed();

    ctx.log.info(LogMessages.searchPlanCount(plan.length));
    for (const [entry, source] of industryMappings(plan)) {
        ctx.log.info(LogMessages.industryResolved(source, entry));
    }
    for (const keyword of input.unresolvedIndustryKeywords ?? []) {
        ctx.log.warning(LogMessages.industryUnresolved(keyword));
    }

    const pushEnriched = async (
        record: CompanySearchRecord,
        wantProfile: boolean,
        wantLeadDetails: boolean,
    ): Promise<boolean> => {
        const profile = wantProfile && record.company_number && !record.detailsFetched
            ? await loadCompanyProfile(client, record.company_number)
            : null;

        let merged = profile ? mergeProfileIntoSearch(record, profile) : record;
        if (!profile && wantProfile && record.company_number && !record.detailsFetched) {
            ctx.log.warning(LogMessages.enrichFailed(record.company_name ?? record.company_number));
        }

        if (wantLeadDetails) {
            const lead = await loadLeadDetails(client, merged.company_name, merged.registered_office_address);
            merged = mergeLeadDetailsIntoSearch(merged, lead);
        }

        return ctx.pushData(merged, `company:${merged.company_number ?? merged.position}`);
    };

    /* ── Company numbers: looked up directly, one row each ─────────────── */
    for (const [index, entry] of numberEntries.entries()) {
        if (!(await state.canContinue(maxItems))) return;
        const companyNumber = companyNumberFromInput(entry);
        if (!companyNumber) {
            ctx.log.warning(LogMessages.searchNoMore(index + 1));
            continue;
        }
        if (index > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(entry, 1));

        try {
            const profile = await client.getCompanyProfile(companyNumber);
            let record = mapProfileAsSearchCard(profile, entry, 1);
            if (input.nameContactDetails) {
                const lead = await loadLeadDetails(client, record.company_name, record.registered_office_address);
                record = mergeLeadDetailsIntoSearch(record, lead);
            }
            const ok = await ctx.pushData(record, `company:${companyNumber}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsMissing(entry));
        }
    }

    /* ── Every planned search, each with its own location and cap ──────── */
    await mapWithConcurrency(plan, KEYWORD_CONCURRENCY, async (item, index) => {
        if (!(await state.canContinue(maxItems))) return;
        if (index > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(item.label, item.amount));

        let page = 1;
        let collected = 0;
        const pending: CompanySearchRecord[] = [];
        // Enrichment follows the section the search came from, so an industry
        // list and a name list can ask for different things in one run.
        const wantProfile = item.fullDetails;
        const wantLeadDetails = item.contactDetails;
        const needsBuffer = wantProfile || wantLeadDetails;
        const useAdvanced = Boolean(item.sicCode || item.location || hasFilters(input));

        while (collected < item.amount && (await state.canContinue(maxItems))) {
            const result = await client
                .searchCompanies({
                    keyword: item.keyword,
                    useAdvanced,
                    sicCodes: item.sicCode ? [item.sicCode] : [],
                    location: item.location,
                    status: input.searchStatus,
                    companyType: input.searchCompanyType,
                    nameExcludes: input.searchNameExcludes,
                    incorporatedFrom: input.searchIncorporatedFrom,
                    incorporatedTo: input.searchIncorporatedTo,
                    dissolvedFrom: input.searchDissolvedFrom,
                    dissolvedTo: input.searchDissolvedTo,
                    page,
                })
                .catch(() => null);

            if (!result) {
                ctx.log.warning(LogMessages.detailsFailed(item.label));
                break;
            }
            if (!result.companies.length) {
                ctx.log.info(LogMessages.searchNoMore(page));
                break;
            }
            ctx.log.info(LogMessages.searchPage(page, result.companies.length));

            const ordered = useAdvanced ? result.companies : rankByKeyword(result.companies, item.keyword);
            for (const card of ordered) {
                if (collected >= item.amount) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapSearchCard(card, item.label, collected);

                if (!needsBuffer) {
                    // Fast path: stream the card the moment it is discovered.
                    const ok = await ctx.pushData(record, `company:${record.company_number}`);
                    if (!ok) return;
                } else {
                    pending.push(record);
                }
            }

            if (!result.hasMore) break;
            page += 1;
            await jitterPause();
        }

        if (pending.length && needsBuffer && (await state.canContinue(maxItems))) {
            // Say what is actually being added — the two enrichments are different jobs.
            ctx.log.info(wantProfile ? LogMessages.enrichStart(pending.length) : LogMessages.leadDetailsStart(pending.length));
            await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                await pushEnriched(base, wantProfile, wantLeadDetails);
            });
            ctx.log.info(wantProfile ? LogMessages.enrichDone(pending.length) : LogMessages.leadDetailsDone(pending.length));
        }
    });

    ctx.log.info(LogMessages.searchDone((await state.getTotalPushed()) - startingTotal));
}

function hasFilters(input: NormalizedInput): boolean {
    return Boolean(
        input.searchStatus ||
            input.searchCompanyType ||
            input.searchNameExcludes ||
            input.searchIncorporatedFrom ||
            input.searchIncorporatedTo ||
            input.searchDissolvedFrom ||
            input.searchDissolvedTo,
    );
}

/** Each industry the plan will search, paired with the words that asked for it. */
function industryMappings(plan: SearchPlanItem[]): Array<[string, string]> {
    const seen = new Set<string>();
    const mappings: Array<[string, string]> = [];
    for (const item of plan) {
        if (!item.sicCode || item.label === `industry code ${item.sicCode}`) continue;
        const key = `${item.label}|${item.sicCode}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const entry = lookupSicCode(item.sicCode);
        mappings.push([`${item.sicCode}${entry ? ` ${entry.description}` : ''}`, item.label]);
    }
    return mappings;
}
