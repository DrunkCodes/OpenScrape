/**
 * Live smoke test — exercises the collection core and every mapper against the
 * real register, then asserts the parsed shapes.
 *
 * Run: npx tsx src/smokeTest.ts
 * Optional: set DATAIMPULSE_USER / DATAIMPULSE_PASS in .env to route through
 * the residential gateway. Credentials are never printed.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CompaniesHouseClient, CompaniesHouseClientError } from './utils/companiesHouseClient.js';
import { safeErrorMessage } from './utils/safeLog.js';
import { normalizeInput, normalizeSicCodes, splitSicCodes, validateInput } from './normalizeInput.js';
import { INDUSTRY_PRESETS, lookupSicCode, resolveIndustryKeyword, resolveIndustryPreset } from './utils/industryLookup.js';
import { parseCustomerBrief } from './utils/customerBrief.js';
import { SIC_CODES } from './data/sicCodes.js';
import { buildRotatingProxyUrls, readProxyEnv } from './utils/proxy.js';
import {
    companyNumberFromInput,
    looksLikeCompanyNumber,
    mapCharge,
    mapCompanyDetails,
    mapFiling,
    mapInsolvencyCase,
    mapOfficer,
    mapOwnership,
    mapProfileAsSearchCard,
    mapSearchCard,
    mapUrlScrape,
} from './utils/mapping.js';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function loadDotenv(): void {
    const envPath = resolve(PROJECT_ROOT, '.env');
    if (!existsSync(envPath)) return;
    for (const line of readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
        const eq = trimmed.indexOf('=');
        process.env[trimmed.slice(0, eq).trim()] ??= trimmed.slice(eq + 1).trim();
    }
}

let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) {
        console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`);
    } else {
        failures += 1;
        console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`);
    }
}

async function main(): Promise<void> {
    loadDotenv();

    const config = readProxyEnv();
    let proxyUrls = config ? buildRotatingProxyUrls(config) : [];
    let proxyIndex = 0;
    const client = new CompaniesHouseClient({
        getProxyUrl: async () => {
            if (!proxyUrls.length) return undefined;
            const url = proxyUrls[proxyIndex % proxyUrls.length];
            proxyIndex += 1;
            return url;
        },
        log: () => undefined,
    });

    if (proxyUrls.length && !(await client.probeConnection())) {
        console.warn('Local gateway could not reach the register — using a direct connection for this check.');
        proxyUrls = [];
    }

    await client.warmUp();

    console.log('\n== Company Search (plain name search) ==');
    const search = await client.searchCompanies({ keyword: 'monzo', useAdvanced: false, page: 1 });
    check('returns company cards', search.companies.length > 0, `${search.companies.length} card(s)`);
    check(
        'name matches are present in the page',
        search.companies.some((card) => (card.company_name ?? '').toUpperCase().includes('MONZO')),
    );
    check(
        'previous-name matches are captured',
        search.companies.some((card) => card.previous_names.length > 0),
    );
    check(
        'at least one card carries an incorporation date',
        search.companies.some((card) => Boolean(card.incorporated_on)),
        search.companies.find((card) => card.incorporated_on)?.incorporated_on ?? '',
    );
    check(
        'incorporation dates carry no trailing status text',
        search.companies.every((card) => !/\s[-–]\s/.test(card.incorporated_on ?? '')),
    );
    check(
        'status trailers are captured as company_status',
        search.companies.some((card) => Boolean(card.company_status)),
        search.companies.find((card) => card.company_status)?.company_status ?? '',
    );
    if (search.companies.length) {
        const card = search.companies[0];
        check('card has a company number', Boolean(card.company_number), card.company_number ?? '');
        check('card has a name', Boolean(card.company_name), card.company_name ?? '');
        check('card has an address', Boolean(card.registered_office_address));
        const record = mapSearchCard(card, 'monzo', 1);
        check('record carries featureType/url/scrapedAt', record.featureType === 'company_search' && Boolean(record.url) && Boolean(record.scrapedAt));
        check('jurisdiction resolved', Boolean(record.country_of_registration), record.country_of_registration ?? '');
    }

    console.log('\n== Company number detection ==');
    check('8-digit number detected', looksLikeCompanyNumber('09446231'));
    check('Scotland prefix detected', looksLikeCompanyNumber('SC012298'));
    check('Northern Ireland prefix detected', looksLikeCompanyNumber('NI024553'));
    check('company link resolved', companyNumberFromInput('https://find-and-update.company-information.service.gov.uk/company/00445790') === '00445790');
    check('name is not treated as a number', !looksLikeCompanyNumber('brewdog'));
    check('bare number resolved', companyNumberFromInput('09446231') === '09446231');

    console.log('\n== Company Search (advanced filters) ==');
    const advanced = await client.searchCompanies({
        keyword: 'properties',
        useAdvanced: true,
        sicCodes: ['68209'],
        status: 'active',
        page: 1,
    });
    check('returns filtered cards', advanced.companies.length > 0, `${advanced.companies.length} card(s)`);
    if (advanced.companies.length) {
        const card = advanced.companies[0];
        check('advanced card has a status', Boolean(card.company_status), card.company_status ?? '');
        check('advanced card has a company type', Boolean(card.company_type), card.company_type ?? '');
        check('advanced card has SIC codes', card.sic_codes.length > 0, card.sic_codes.join(','));
    }

    // A single industry code per search: two codes must yield two live searches,
    // never one combined query (which the register answers with zero rows).
    console.log('\n== Company Search (industry codes) ==');
    check('single code returns rows', advanced.companies.length > 0);
    const combined = await client.searchCompanies({ keyword: '', useAdvanced: true, sicCodes: ['68209', '47110'], page: 1 });
    check('a combined code list returns nothing', combined.companies.length === 0);
    for (const code of ['68209', '47110']) {
        const one = await client.searchCompanies({ keyword: '', useAdvanced: true, sicCodes: [code], status: 'active', page: 1 });
        check(`code ${code} searched on its own returns rows`, one.companies.length > 0, `${one.companies.length} row(s)`);
    }
    check('splitSicCodes flattens a pasted list', splitSicCodes(['62020, 70229']).join('|') === '62020|70229');
    check('normalizeSicCodes drops invalid entries', normalizeSicCodes(['62020', 'nope', '47110,70229']).join('|') === '62020|47110|70229');

    console.log('\n== Industry reference ==');
    check('official reference is bundled', SIC_CODES.length > 500, `${SIC_CODES.length} codes`);
    check('every code is 5 digits', SIC_CODES.every((entry) => /^\d{5}$/.test(entry.code)));
    check('every code has a description', SIC_CODES.every((entry) => entry.description.length > 3));
    check('known code resolves', lookupSicCode('43220')?.description === 'Plumbing, heat and air-conditioning installation', lookupSicCode('43220')?.description ?? '');
    check('unknown code is absent', lookupSicCode('00000') === undefined);

    console.log('\n== Industry keywords (plain English) ==');
    const expectTop = (keyword: string, code: string) => {
        const top = resolveIndustryKeyword(keyword, 3)[0];
        check(`"${keyword}" resolves to ${code}`, top?.code === code, top ? `${top.code} ${top.description}` : 'no match');
    };
    expectTop('plumbing', '43220');
    expectTop('plumber', '43220');
    expectTop('electrician', '43210');
    expectTop('software', '62012');
    expectTop('it', '62020');
    expectTop('daycare', '88910');
    expectTop('office cleaning', '81210');
    expectTop('logistics', '49410');
    expectTop('gym', '93130');
    check(
        '"coffee shop" reaches cafes and restaurants',
        resolveIndustryKeyword('coffee shop', 3).some((match) => ['56101', '56102'].includes(match.code)),
        resolveIndustryKeyword('coffee shop', 3).map((match) => match.code).join(','),
    );
    check('a nonsense keyword matches nothing', resolveIndustryKeyword('nonsensewordxyz', 3).length === 0);
    check('limit is respected', resolveIndustryKeyword('cleaning', 2).length <= 2);
    check('every match carries a score and a source phrase', resolveIndustryKeyword('restaurant', 3).every((m) => m.score >= 30 && Boolean(m.matchedBy)));

    console.log('\n== Ready-made sectors ==');
    check('sectors are defined', INDUSTRY_PRESETS.length >= 25, `${INDUSTRY_PRESETS.length} sectors`);
    const unknownPresetCodes = INDUSTRY_PRESETS.flatMap((preset) => preset.codes).filter((code) => !lookupSicCode(code));
    check('every sector code exists in the official reference', unknownPresetCodes.length === 0, unknownPresetCodes.join(',') || 'all valid');
    check('sector keys are unique', new Set(INDUSTRY_PRESETS.map((preset) => preset.key)).size === INDUSTRY_PRESETS.length);
    check('a sector is found by its key', resolveIndustryPreset('it_software')?.codes.includes('62020') === true);
    check('a sector is found by its label', resolveIndustryPreset('IT & software')?.key === 'it_software');
    check('a sector is found by typing it loosely', resolveIndustryPreset('Trades & home services')?.key === 'trades');
    check('an unknown sector is not a sector', resolveIndustryPreset('nonsensewordxyz') === undefined);
    check('every sector is reachable by label', INDUSTRY_PRESETS.every((preset) => resolveIndustryPreset(preset.label)?.key === preset.key));

    console.log('\n== Input form ==');
    const schema = JSON.parse(readFileSync(resolve(PROJECT_ROOT, '.actor/input_schema.json'), 'utf-8')) as {
        properties: Record<string, { default?: unknown; title?: string; sectionCaption?: string; prefill?: unknown }>;
    };
    const formFields = Object.keys(schema.properties);
    check('the form has an industry switch, on by default', schema.properties.enableIndustrySearch?.default === true);
    check('the form has a name switch, off by default', schema.properties.enableNameSearch?.default === false);
    check(
        'each search section carries its own settings',
        ['industryMaxResults', 'industryFullDetails', 'industryContactDetails', 'nameMaxResults', 'nameFullDetails', 'nameContactDetails', 'lookupContactDetails'].every(
            (field) => formFields.includes(field),
        ),
    );
    check(
        'the removed shared switches are gone from the form',
        ['enableCompanySearch', 'searchMaxResults', 'searchFetchFullDetails', 'enableLeadDetails'].every((field) => !formFields.includes(field)),
    );
    check(
        'name search is prefilled even while switched off',
        Array.isArray(schema.properties.searchKeywords?.prefill) && (schema.properties.searchKeywords.prefill as string[]).length > 0,
    );
    check(
        'no field title or section heading says "optional"',
        Object.values(schema.properties).every(
            (field) => !/optional/i.test(field.title ?? '') && !/optional/i.test(field.sectionCaption ?? ''),
        ),
    );

    console.log('\n== Search plan ==');
    const byRows = normalizeInput({
        enableIndustrySearch: true,
        industrySearches: [
            { industry: 'plumbing', location: 'Leeds', maxCompanies: 5 },
            { industry: 'trades', location: 'Manchester' },
        ],
        industryCodesPerKeyword: 1,
        industryMaxResults: 7,
    });
    // One keyword row resolved to a single code, and the sector row expanded to all four of its codes.
    check('the plan expands every resolved code', byRows.searchPlan.length === 5, `${byRows.searchPlan.length} entries`);
    check('the row cap is honoured', byRows.searchPlan[0].amount === 5 && byRows.searchPlan[4].amount === 7);
    check('each row carries its own location', byRows.searchPlan[0].location === 'Leeds' && byRows.searchPlan[4].location === 'Manchester');
    check('a sector row expands to its codes', byRows.searchPlan[1].sicCode === '43210', byRows.searchPlan[1].sicCode ?? '');
    check('the row label becomes search_keyword', byRows.searchPlan[0].label === 'plumbing' && byRows.searchPlan[1].label === 'Trades & home services');
    check('a sector list defaults to active companies', byRows.searchStatus === 'active', byRows.searchStatus);
    check('budget is the sum of the row caps', byRows.maxItems === 33, `maxItems=${byRows.maxItems}`);

    const nameSearch = normalizeInput({
        enableIndustrySearch: false,
        enableNameSearch: true,
        searchKeywords: ['monzo'],
        nameMaxResults: 4,
    });
    check('a name search is planned once', nameSearch.searchPlan.length === 1 && nameSearch.searchPlan[0].keyword === 'monzo');
    check('a name search is not force-filtered to active', nameSearch.searchStatus === '', nameSearch.searchStatus || '(none)');
    check(
        'a name list alone searches names',
        normalizeInput({ enableIndustrySearch: false, enableNameSearch: true, searchKeywords: ['monzo'] }).searchPlan.length === 1,
    );

    // Each search section carries its own enrich switches, so one run can ask
    // for contacts on an industry list and nothing extra on a name list.
    const splitEnrich = normalizeInput({
        enableIndustrySearch: true,
        enableNameSearch: true,
        industrySearches: [{ industry: 'plumbing' }],
        searchKeywords: ['monzo'],
        industryContactDetails: true,
        nameFullDetails: true,
    });
    const industryItems = splitEnrich.searchPlan.filter((item) => !item.keyword);
    const nameItems = splitEnrich.searchPlan.filter((item) => item.keyword);
    check('industry rows take the industry switches', industryItems.length > 0 && industryItems.every((item) => item.contactDetails && !item.fullDetails));
    check('name rows take the name switches', nameItems.length === 1 && nameItems[0].fullDetails && !nameItems[0].contactDetails, JSON.stringify(nameItems[0]));
    const splitCaps = normalizeInput({
        industrySearches: [{ industry: 'plumbing' }],
        industryMaxResults: 3,
        enableNameSearch: true,
        searchKeywords: ['monzo'],
        nameMaxResults: 8,
    });
    check(
        'the two sections use their own caps',
        splitCaps.searchPlan.some((item) => !item.keyword && item.amount === 3) && splitCaps.searchPlan.some((item) => item.keyword && item.amount === 8),
        splitCaps.searchPlan.map((item) => `${item.label}:${item.amount}`).join(' | '),
    );

    const nameAndCode = normalizeInput({
        enableIndustrySearch: true,
        enableNameSearch: true,
        searchKeywords: ['monzo', '09446231'],
        industrySearches: [{ industry: '62020' }],
        industryMaxResults: 4,
        nameMaxResults: 4,
    });
    check('a company number is not planned as a name search', nameAndCode.searchPlan.filter((item) => item.keyword === '09446231').length === 0);
    check('names and a typed industry code both reach the plan', nameAndCode.searchPlan.length === 2, `${nameAndCode.searchPlan.length} entries`);
    check('an industry code typed into a row is used as-is', nameAndCode.searchPlan.some((item) => item.sicCode === '62020'));
    check('an industry code row also defaults to active', nameAndCode.searchStatus === 'active', nameAndCode.searchStatus || '(none)');
    check(
        'names are not searched while the section is off',
        normalizeInput({ industrySearches: [{ industry: 'plumbing' }], searchKeywords: ['monzo'] }).searchPlan.every((item) => !item.keyword),
    );
    check(
        'switched-off sections say so in the run log',
        normalizeInput({ industrySearches: [{ industry: 'plumbing' }], searchKeywords: ['monzo'] }).runNotes.some((note) => note.includes('switched off')),
    );

    // The brief and the list are merged, never duplicated.
    const deduped = normalizeInput({
        enableIndustrySearch: true,
        customerBrief: 'active plumbers in Leeds',
        industrySearches: [{ industry: 'plumbing', location: 'Leeds' }],
    });
    check('the brief and the list do not search the same thing twice', deduped.searchPlan.length === 2, `${deduped.searchPlan.length} entries`);
    check('the listed row keeps its own label', deduped.searchPlan.every((item) => item.label === 'plumbing'));

    const additive = normalizeInput({
        enableIndustrySearch: true,
        customerBrief: 'active plumbers in Leeds',
        industrySearches: [{ industry: 'coffee shops', location: 'Leeds' }],
    });
    check(
        'a brief adds to the rows you already listed',
        additive.searchPlan.some((item) => item.label === 'coffee shops') && additive.searchPlan.some((item) => item.label === 'plumbers'),
    );
    check('the brief says it added a row', additive.customerBriefNotes.some((note) => note.includes('added to your industry rows')), additive.customerBriefNotes.join(' | '));

    const unmatched = normalizeInput({ enableIndustrySearch: true, industrySearches: [{ industry: 'nonsensewordxyz' }] });
    check('unmatched industry entries are recorded', unmatched.unresolvedIndustryKeywords.includes('nonsensewordxyz'));
    check('unmatched industry entries add no searches', unmatched.searchPlan.length === 0);

    console.log('\n== One-sentence brief ==');
    const brief = parseCustomerBrief('active plumbers in Leeds with websites, up to 25 companies');
    check('brief finds the industry', brief.industry === 'plumbers', brief.industry ?? '(none)');
    check('brief ignores the trailing extras', !/websites|companies/i.test(brief.industry ?? ''), brief.industry ?? '');
    check('brief finds the location', brief.location === 'Leeds', brief.location ?? '(none)');
    check('brief finds the status', brief.status === 'active', brief.status ?? '(none)');
    check('brief finds the size', brief.maxResults === 25, String(brief.maxResults));
    check('brief turns on contact details', brief.contactDetails === true);
    check('brief reports what it decided', brief.notes.length >= 4, brief.notes.join(' | '));
    const softwareBrief = parseCustomerBrief('software companies in Bristol incorporated since 2020, with directors');
    check('brief picks up an incorporation window', softwareBrief.incorporatedFrom === '2020-01-01');
    check('brief keeps the location clean of trailing clauses', softwareBrief.location === 'Bristol', softwareBrief.location ?? '(none)');
    check('brief handles "last 3 years"', Boolean(parseCustomerBrief('new restaurants in Bristol from the last 3 years').incorporatedFrom));
    check('brief understands plural industries', normalizeInput({ enableIndustrySearch: true, customerBrief: 'coffee shops in Leeds' }).searchPlan.some((item) => item.sicCode === '56102'), 'coffee shops should reach cafes');
    check('brief understands dissolved', parseCustomerBrief('dissolved construction firms in Leeds').status === 'dissolved');
    check('brief understands "including dissolved"', parseCustomerBrief('plumbers in Leeds including dissolved companies').statusExplicitlyAny === true);
    check('brief collects officers when asked', parseCustomerBrief('marketing agencies in London with directors').enableOfficers === true);
    check('an empty brief decides nothing', parseCustomerBrief('').notes.length === 0 && parseCustomerBrief('').industry === undefined);

    const briefInput = normalizeInput({ enableIndustrySearch: true, customerBrief: 'active plumbers in Leeds with websites, up to 25 companies' });
    check('brief becomes a search row', briefInput.searchPlan.some((item) => item.label === 'plumbers' && item.location === 'Leeds'));
    check('brief sets the row cap', briefInput.searchPlan.every((item) => item.amount === 25));
    check('brief enables contact details', briefInput.industryContactDetails === true && briefInput.searchPlan.every((item) => item.contactDetails));
    check('brief leaves search_keyword clean', briefInput.searchPlan[0].label === 'plumbers', briefInput.searchPlan[0].label);
    const briefNoIndustry = normalizeInput({ enableIndustrySearch: false, customerBrief: 'active plumbers in Leeds' });
    check('a brief cannot search an industry you switched off', briefNoIndustry.searchPlan.length === 0 && briefNoIndustry.customerBriefNotes.some((note) => note.includes('switched off')), briefNoIndustry.customerBriefNotes.join(' | '));
    const explicitWins = normalizeInput({
        enableIndustrySearch: true,
        customerBrief: 'active plumbers in Leeds',
        searchStatus: 'dissolved',
        searchKeywords: ['monzo'],
    });
    check('an explicit status beats the brief', explicitWins.searchStatus === 'dissolved');
    check('brief notes explain what was ignored', explicitWins.customerBriefNotes.some((note) => note.includes('ignored')), explicitWins.customerBriefNotes.join(' | '));

    console.log('\n== Input validation ==');
    const runValidation = (raw: Record<string, unknown>): string | null => {
        try {
            validateInput(normalizeInput(raw as never));
            return null;
        } catch (error) {
            return safeErrorMessage(error);
        }
    };
    const expectRejected = (label: string, raw: Record<string, unknown>, expectText: string) => {
        const message = runValidation(raw);
        check(label, Boolean(message && message.toLowerCase().includes(expectText.toLowerCase())), message?.slice(0, 70) ?? 'no error raised');
    };
    const expectAccepted = (label: string, raw: Record<string, unknown>) => {
        const message = runValidation(raw);
        check(label, message === null, message?.slice(0, 70) ?? '');
    };
    expectRejected('an unmatched industry is rejected', { enableIndustrySearch: true, industrySearches: [{ industry: 'nonsensewordxyz' }] }, 'No industry matched');
    expectRejected('an unmatched brief is rejected', { enableIndustrySearch: true, customerBrief: 'nonsensewordxyz in Leeds' }, 'No industry matched');
    expectRejected('an empty search is rejected', {}, 'no industries were listed');
    expectRejected('a 3-digit industry code is rejected', { enableIndustrySearch: true, industrySearches: [{ industry: '123' }] }, 'Invalid industry code');
    expectRejected('a named-but-unknown industry is rejected', { enableIndustrySearch: true, industrySearches: [{ industry: 'zonking' }] }, 'No industry matched');
    expectRejected('industry search on with no rows is rejected', { enableIndustrySearch: true }, 'no industries were listed');
    expectRejected('name search on with no names is rejected', { enableIndustrySearch: false, enableNameSearch: true }, 'no names or numbers were listed');
    expectRejected('officers without a company list is rejected', { enableIndustrySearch: false, enableOfficers: true }, 'Companies to look up');
    expectRejected('a bad webhook URL is rejected', { enableIndustrySearch: true, industrySearches: [{ industry: 'plumbing' }], webhookUrl: 'not-a-url' }, 'webhookUrl');
    expectAccepted('an industry row alone is accepted', { enableIndustrySearch: true, industrySearches: [{ industry: 'plumbing' }] });
    expectAccepted('a location filter alone is accepted', { enableIndustrySearch: true, searchLocation: 'Leeds' });
    expectAccepted('a bad industry row alongside a good one is accepted', { enableIndustrySearch: true, industrySearches: [{ industry: 'plumbing' }, { industry: 'nonsensewordxyz' }] });
    expectAccepted('names alone are accepted when industry search is off', { enableIndustrySearch: false, enableNameSearch: true, searchKeywords: ['monzo'] });
    expectAccepted('both search sections together are accepted', { enableIndustrySearch: true, industrySearches: [{ industry: 'plumbing' }], enableNameSearch: true, searchKeywords: ['monzo'] });

    // MONZO BANK LIMITED — an active company with accounts, officers, filings and owners.
    const companyNumber = '09446231';

    console.log(`\n== Company Profile ${companyNumber} ==`);
    const profile = await client.getCompanyProfile(companyNumber);
    check('profile has a name', Boolean(profile.company_name), profile.company_name ?? '');
    check('profile has a status', Boolean(profile.company_status), profile.company_status ?? '');
    check('profile has a registered office address', Boolean(profile.registered_office_address));
    check('profile has nature of business', profile.nature_of_business.length > 0, profile.nature_of_business[0]?.description ?? '');
    check('profile has accounts dates', Boolean(profile.accounts.next_made_up_to && profile.accounts.last_made_up_to), `${profile.accounts.next_made_up_to} / ${profile.accounts.last_made_up_to}`);
    check('profile has confirmation statement dates', Boolean(profile.confirmation_statement.last_statement_date), profile.confirmation_statement.last_statement_date ?? '');
    const details = mapCompanyDetails(profile);
    check('company_details record is complete', details.featureType === 'company_details' && Boolean(details.company_url));
    const asSearch = mapProfileAsSearchCard(profile, companyNumber, 1);
    check('profile maps into a company_search row', asSearch.featureType === 'company_search' && asSearch.detailsFetched === true);
    const scraped = mapUrlScrape(profile, details.url);
    check('scrape_by_url record maps', scraped.featureType === 'scrape_by_url' && scraped.company_number === profile.company_number);

    console.log(`\n== Officers ${companyNumber} ==`);
    const officers = await client.getOfficers(companyNumber, { page: 1 });
    check('returns officers', officers.officers.length > 0, `${officers.officers.length} officer(s)`);
    check('officers page carries the company name', Boolean(officers.companyName), officers.companyName ?? '');
    if (officers.officers.length) {
        const officer = officers.officers[0];
        check('officer has a name', Boolean(officer.officer_name), officer.officer_name ?? '');
        check('officer has a role', Boolean(officer.officer_role), officer.officer_role ?? '');
        const record = mapOfficer(officer, { company_number: companyNumber, company_name: officers.companyName }, 1);
        check('officer record is complete', record.featureType === 'officers' && Boolean(record.url));
    }

    console.log(`\n== Filing history ${companyNumber} ==`);
    const filings = await client.getFilingHistory(companyNumber, { page: 1 });
    check('returns filings', filings.filings.length > 0, `${filings.filings.length} filing(s)`);
    if (filings.filings.length) {
        const filing = filings.filings[0];
        check('filing has a date', Boolean(filing.filing_date), filing.filing_date ?? '');
        check('filing has a description', Boolean(filing.filing_description));
        const record = mapFiling(filing, { company_number: companyNumber, company_name: filings.companyName }, 1);
        check('filing record is complete', record.featureType === 'filing_history' && Boolean(record.url));
    }

    console.log('\n== Charges (company with registered charges) ==');
    const charges = await client.getCharges('NI039192', { page: 1 });
    check('returns charges', charges.charges.length > 0, `${charges.charges.length} charge(s)`);
    check('totals parsed', charges.total !== null, `total=${charges.total} outstanding=${charges.outstanding} satisfied=${charges.satisfied}`);
    if (charges.charges.length) {
        const charge = charges.charges[0];
        check('charge has a code', Boolean(charge.charge_code), charge.charge_code ?? '');
        check('charge created date is a date (not a label)', /\d{4}/.test(charge.charge_created_on ?? ''), charge.charge_created_on ?? '');
        check('charge delivered date is a date (not a label)', charge.charge_delivered_on === null || /\d{4}/.test(charge.charge_delivered_on), charge.charge_delivered_on ?? 'null');
        check('charge status is a status (not a label)', /outstanding|satisfied/i.test(charge.charge_status ?? ''), charge.charge_status ?? '');
        check('charge description is not a label', (charge.charge_description ?? '').toLowerCase() !== 'brief description', charge.charge_description ?? '');
        const record = mapCharge(charge, charges, { company_number: 'NI039192', company_name: charges.companyName }, 1);
        check('charge record is complete', record.featureType === 'charges' && record.total_charges !== null);
    }

    console.log('\n== Insolvency (company in liquidation) ==');
    const insolvency = await client.getInsolvency('NI021765');
    check('returns insolvency cases', insolvency.cases.length > 0, `${insolvency.cases.length} case(s)`);
    if (insolvency.cases.length) {
        const insolvencyCase = insolvency.cases[0];
        check('case has a type', Boolean(insolvencyCase.case_type), insolvencyCase.case_type ?? '');
        const record = mapInsolvencyCase(
            insolvencyCase,
            { company_number: 'NI021765', company_name: insolvency.companyName },
            1,
        );
        check('insolvency record is complete', record.featureType === 'insolvency' && Boolean(record.url));
    }

    console.log(`\n== Ownership ${companyNumber} ==`);
    const ownership = await client.getOwnership(companyNumber);
    check('returns owners or statements', ownership.owners.length > 0, `${ownership.owners.length} row(s)`);
    if (ownership.owners.length) {
        const owner = ownership.owners[0];
        check('owner has a name or statement', Boolean(owner.owner_name || owner.statement));
        const record = mapOwnership(
            owner,
            { company_number: companyNumber, company_name: ownership.companyName },
            1,
            ownership.owners.length,
        );
        check('ownership record is complete', record.featureType === 'significant_control' && Boolean(record.url));
    }

    console.log('\n== Error hygiene (simulated failures) ==');
    const simulated: Array<[string, unknown]> = [
        ['dns drop', Object.assign(new Error('getaddrinfo ENOTFOUND gw.example-gateway.internal'), { code: 'ENOTFOUND' })],
        ['timeout', new Error('Headers Timeout Error')],
        ['not found', new CompaniesHouseClientError('Company not found', 404)],
        ['upstream', new CompaniesHouseClientError('boom https://example.com/path?q=secret', 503)],
    ];
    for (const [label, error] of simulated) {
        const message = safeErrorMessage(error);
        check(
            `${label} surfaces a sanitized sentence only`,
            !/enotfound|example|internal|https?:|\/|@/i.test(message),
            message,
        );
    }

    console.log('\n== Secrecy check ==');
    const serialized = JSON.stringify([
        search.companies.length ? mapSearchCard(search.companies[0], 'monzo', 1) : null,
        details,
        asSearch,
        scraped,
    ]);
    for (const forbidden of ['proxy', 'ProxyAgent', 'undici', 'cheerio', 'headers', 'cookie', 'includeRaw', 'raw_data']) {
        check(`no "${forbidden}" leaked into rows`, !serialized.toLowerCase().includes(forbidden.toLowerCase()));
    }

    console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`);
    process.exit(failures === 0 ? 0 : 1);
}

main().catch(() => {
    // Never print raw errors — they can contain connection details.
    console.error('Smoke test could not run — the register was not reachable for this check.');
    process.exit(1);
});
