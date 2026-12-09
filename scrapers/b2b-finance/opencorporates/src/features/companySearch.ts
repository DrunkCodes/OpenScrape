/**
 * Company Search — the primary discovery feature. Every discovered company
 * becomes exactly one row: streamed immediately on the fast path, or enriched
 * in place (full public profile and/or contact details) when those checkboxes
 * are on. Nothing is ever filtered out.
 */

import type { ActorInput, CompanySearchRecord, RunContext } from '../types.js';
import type { CompanyCard, OpenCorporatesClient } from '../utils/openCorporatesClient.js';
import { mapSearchCard, mergeLeadDetailsIntoSearch, mergeProfileIntoSearch } from '../utils/mapping.js';
import { loadCompanyProfile, loadLeadDetails } from '../utils/companyEnrichment.js';
import { DETAIL_CONCURRENCY, KEYWORD_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

function dedupeKeyFor(record: CompanySearchRecord): string {
    return record.company_url ?? `company:${record.company_name ?? 'unknown'}`;
}

/**
 * Within one result page, the companies that actually match the search term go
 * first: a name that starts with the term, or any previous name that contains
 * it. Everything else keeps its published order. This only changes ordering —
 * nothing is dropped.
 */
function rankByKeyword(cards: CompanyCard[], keyword: string): CompanyCard[] {
    const needle = keyword.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!needle) return cards;

    const compact = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, '');
    const direct: CompanyCard[] = [];
    const rest: CompanyCard[] = [];

    for (const card of cards) {
        const name = compact(card.company_name ?? '');
        const previousHit = card.previous_names.some((previous) => compact(previous).includes(needle));
        if (name.startsWith(needle) || name === needle || previousHit) direct.push(card);
        else rest.push(card);
    }

    return direct.length ? [...direct, ...rest] : cards;
}

export async function runCompanySearch(
    input: ActorInput,
    client: OpenCorporatesClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const keywords = (input.searchKeywords ?? []).map((value) => String(value).trim()).filter(Boolean);
    if (!keywords.length) {
        ctx.log.warning(LogMessages.searchSkipNoKeywords);
        return;
    }

    const amount = Math.min(Math.max(input.searchMaxResults ?? 10, 1), 500);
    const wantProfile = input.searchFetchFullDetails === true;
    const wantLeadDetails = input.enableLeadDetails === true;
    const needsBuffer = wantProfile || wantLeadDetails;
    const startingTotal = await state.getTotalPushed();

    ctx.log.info(
        `Company Search: ${keywords.length} search term(s), up to ${amount} company row(s) each` +
            (input.searchJurisdiction ? ` (jurisdiction: ${input.searchJurisdiction})` : '') +
            (input.searchCompanyType ? ` (type: ${input.searchCompanyType})` : ''),
    );

    const pushEnriched = async (record: CompanySearchRecord): Promise<boolean> => {
        let row = record;

        if (wantProfile && row.jurisdiction_code && row.company_number) {
            const profile = await loadCompanyProfile(client, row.jurisdiction_code, row.company_number);
            if (profile) row = mergeProfileIntoSearch(row, profile);
            else ctx.log.warning(LogMessages.enrichFailed(row.company_name ?? row.company_number));
        }

        if (wantLeadDetails) {
            const lead = await loadLeadDetails(client, row.company_name);
            row = mergeLeadDetailsIntoSearch(row, lead);
        }

        return ctx.pushData(row, dedupeKeyFor(row));
    };

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword, index) => {
        if (!(await state.canContinue(maxItems))) return;
        if (index > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(keyword, amount));

        let page = 1;
        let collected = 0;
        let reportedLogged = false;
        const pending: CompanySearchRecord[] = [];

        while (collected < amount && (await state.canContinue(maxItems))) {
            const result = await client
                .searchCompanies({
                    keyword,
                    jurisdictionCode: input.searchJurisdiction || undefined,
                    companyType: input.searchCompanyType || undefined,
                    status: input.searchStatus,
                    sort: input.searchSort,
                    page,
                })
                .catch(() => null);

            if (!result) {
                ctx.log.warning(LogMessages.detailsFailed(keyword));
                break;
            }
            if (!result.items.length) {
                ctx.log.info(LogMessages.searchNoMore(page));
                break;
            }
            if (!reportedLogged && result.totalReported !== null) {
                ctx.log.info(LogMessages.searchTotalReported(result.totalReported));
                reportedLogged = true;
            }
            ctx.log.info(LogMessages.searchPage(page, result.items.length));

            for (const card of rankByKeyword(result.items, keyword)) {
                if (collected >= amount) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapSearchCard(card, keyword, collected);

                if (!needsBuffer) {
                    // Fast path: stream the card the moment it is discovered.
                    if (!(await ctx.pushData(record, dedupeKeyFor(record)))) return;
                } else {
                    pending.push(record);
                }
            }

            if (!result.hasMore) break;
            page += 1;
            await jitterPause();
        }

        if (pending.length && needsBuffer && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(pending.length));
            await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                await pushEnriched(base);
            });
            ctx.log.info(LogMessages.enrichDone(pending.length));
        }
    });

    ctx.log.info(LogMessages.searchDone((await state.getTotalPushed()) - startingTotal));
}
