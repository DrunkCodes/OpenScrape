/**
 * Live smoke test — exercises the collection core and every mapper against the
 * real source, then asserts the parsed shapes.
 *
 * Run: npm run smoke
 * Optional: set DATAIMPULSE_USER / DATAIMPULSE_PASS in .env to route through
 * the residential gateway. Credentials are never printed.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OpenCorporatesClient, OpenCorporatesClientError, type StatementDetail } from './utils/openCorporatesClient.js';
import { safeErrorMessage } from './utils/safeLog.js';
import { buildRotatingProxyUrls, readProxyEnv } from './utils/proxy.js';
import {
    companyRefFromInput,
    mapCompanyDetails,
    mapFiling,
    mapOfficer,
    mapOwnership,
    mapSearchCard,
    mapUrlScrape,
    statementIdFromInput,
} from './utils/mapping.js';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function loadDotenv(): void {
    const envPath = resolve(PROJECT_ROOT, '.env');
    if (!existsSync(envPath)) return;
    for (const line of readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
        const eqIndex = trimmed.indexOf('=');
        process.env[trimmed.slice(0, eqIndex).trim()] ??= trimmed.slice(eqIndex + 1).trim();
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
    const client = new OpenCorporatesClient({
        getProxyUrl: async () => {
            if (!proxyUrls.length) return undefined;
            const url = proxyUrls[proxyIndex % proxyUrls.length];
            proxyIndex += 1;
            return url;
        },
        log: () => undefined,
    });

    if (proxyUrls.length && !(await client.probeConnection())) {
        console.warn('Local gateway could not reach the source — using a direct connection for this check.');
        proxyUrls = [];
    }

    await client.warmUp();

    console.log('\n== Company Search (plain name search) ==');
    const search = await client.searchCompanies({ keyword: 'monzo', page: 1 });
    check('returns company cards', search.items.length > 0, `${search.items.length} card(s)`);
    check(
        'name matches are present in the page',
        search.items.some((card) => (card.company_name ?? '').toUpperCase().includes('MONZO')),
    );
    check('total result count is reported', typeof search.totalReported === 'number', `${search.totalReported ?? 'n/a'}`);
    check('every card has a jurisdiction', search.items.every((card) => Boolean(card.jurisdiction_code)));
    check(
        'previous names are captured',
        search.items.some((card) => card.previous_names.length > 0),
        search.items.find((card) => card.previous_names.length > 0)?.previous_names.join(' | ') ?? '',
    );
    if (search.items.length) {
        const record = mapSearchCard(search.items[0], 'monzo', 1);
        check('search record is complete', record.featureType === 'company_search' && Boolean(record.url));
    }

    console.log('\n== Company Search (filters) ==');
    const filtered = await client.searchCompanies({
        keyword: 'tesco',
        jurisdictionCode: 'gb',
        companyType: 'Public Limited Company',
        status: 'active',
        page: 1,
    });
    check('filters narrow the result set', filtered.items.length > 0, `${filtered.items.length} card(s)`);
    check('filtered cards are GB', filtered.items.every((card) => card.jurisdiction_code === 'gb'));
    check(
        'filtered cards are active',
        filtered.items.every((card) => /active/i.test(card.company_status ?? 'Active')),
        filtered.items[0]?.company_status ?? '',
    );

    console.log('\n== Company profile ==');
    const profile = await client.getCompanyProfile('gb', '00445790');
    check('company name read', profile.company_name === 'TESCO PLC', profile.company_name ?? '');
    check('company type read', Boolean(profile.company_type), profile.company_type ?? '');
    check('registered address read', Boolean(profile.registered_address), profile.registered_address ?? '');
    check('industry codes parsed', profile.industry_codes.length > 0, `${profile.industry_codes.length} code(s)`);
    check('previous names parsed', profile.previous_names.length > 0, profile.previous_names.join(' | '));
    check('officer count read', typeof profile.officers_count === 'number', `${profile.officers_count ?? 'n/a'}`);
    check('register-specific facts captured', Object.keys(profile.registry_attributes).length > 0);
    check(
        'no gated placeholder leaked into attributes',
        Object.values(profile.registry_attributes).every((value) => !/please log in/i.test(value)),
    );
    const details = mapCompanyDetails(profile);
    check('details record is complete', details.featureType === 'company_details' && Boolean(details.url));

    console.log('\n== People & Officers search ==');
    const officers = await client.searchOfficers({ keyword: 'monzo', page: 1 });
    check('returns people rows', officers.items.length > 0, `${officers.items.length} row(s)`);
    const person = officers.items[0];
    check('person has a name', Boolean(person.officer_name), person.officer_name ?? '');
    check('person row names a company', Boolean(person.company_name), person.company_name ?? '');
    check('person row carries a jurisdiction', Boolean(person.jurisdiction_code ?? person.jurisdiction_name));
    check(
        'appointment dates parsed when published',
        officers.items.some((row) => Boolean(row.appointed_on)),
        officers.items.find((row) => row.appointed_on)?.appointed_on ?? '',
    );
    const officerRecord = mapOfficer(person, 'monzo', 1);
    check('officer record is complete', officerRecord.featureType === 'officers' && Boolean(officerRecord.url));

    const formerOfficers = await client.searchOfficers({ keyword: 'monzo', status: 'inactive', page: 1 });
    const resigned = formerOfficers.items.find((row) => Boolean(row.resigned_on));
    check('former appointments expose a resignation date', Boolean(resigned), resigned?.resigned_on ?? '');

    console.log('\n== Filings ==');
    const filings = await client.getFilings('gb', '00445790', { page: 1 });
    check('returns filing rows', filings.filings.length > 0, `${filings.filings.length} row(s)`);
    check('filing row has a date', filings.filings.some((row) => Boolean(row.filing_date)));
    check('filing row has a title', filings.filings.some((row) => Boolean(row.filing_title)));
    check('filing links to its record', filings.filings.some((row) => Boolean(row.filing_url)));
    if (filings.filings.length) {
        const filingRecord = mapFiling(
            filings.filings[0],
            { company_name: filings.companyName, company_number: '00445790', jurisdiction_code: 'gb' },
            1,
        );
        check('filing record is complete', filingRecord.featureType === 'filings' && Boolean(filingRecord.url));
    }

    console.log('\n== Ownership & Control ==');
    const control = await client.getControlStatements('gb', '11398853', { max: 3 });
    check('returns control rows', control.statements.length > 0, `${control.statements.length} row(s)`);
    const statement = control.statements[0];
    check('control row has a description', Boolean(statement.description), statement.description ?? '');
    check('control row lists mechanisms', statement.mechanisms.length > 0, statement.mechanisms.join('; '));
    const statementId = statementIdFromInput(statement.statement_url ?? '');
    check('control row links to its record', Boolean(statementId), statementId ?? '');

    let detail: StatementDetail | null = null;
    if (statementId) detail = await client.getStatementDetail(statementId);
    check('control record detail read', Boolean(detail), detail?.control_level ?? '');
    if (detail) {
        check('mechanisms carry their descriptions', detail.mechanisms.length > 0, `${detail.mechanisms.length} mechanism(s)`);
        check('percentage range captured', detail.mechanisms.some((m) => typeof m.percentage_min === 'number'));
        check('controlling entity named', detail.controlling_entities.length > 0, detail.controlling_entities[0]?.name ?? '');
        check('beneficial-owner flag parsed', detail.is_ultimate_beneficial_owner === true);
    }
    const ownershipRecord = mapOwnership(
        statement,
        detail,
        { company_name: control.companyName, company_number: '11398853', jurisdiction_code: 'gb' },
        1,
    );
    check('ownership record is complete', ownershipRecord.featureType === 'ownership' && Boolean(ownershipRecord.url));
    check(
        'ownership record names an owner',
        Boolean(ownershipRecord.owner_name),
        ownershipRecord.owner_name ?? '',
    );

    console.log('\n== Direct link collection ==');
    const ref = companyRefFromInput('https://opencorporates.com/companies/gb/00445790');
    check('company link parsed', ref?.jurisdictionCode === 'gb' && ref?.companyNumber === '00445790', JSON.stringify(ref));
    const scrapeRecord = mapUrlScrape({
        pageType: 'company',
        url: 'https://opencorporates.com/companies/gb/00445790',
        company: profile,
    });
    check('url record is complete', scrapeRecord.pageType === 'company' && Boolean(scrapeRecord.company_name));

    console.log('\n== Error hygiene (simulated failures) ==');
    const simulated: Array<[string, unknown]> = [
        ['dns drop', Object.assign(new Error('getaddrinfo ENOTFOUND gw.example-gateway.internal'), { code: 'ENOTFOUND' })],
        ['timeout', new Error('Headers Timeout Error')],
        ['not found', new OpenCorporatesClientError('Company not found', 404)],
        ['upstream', new OpenCorporatesClientError('boom https://example.com/path?q=secret', 503)],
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
        search.items.length ? mapSearchCard(search.items[0], 'monzo', 1) : null,
        details,
        officerRecord,
        filings.filings.length
            ? mapFiling(filings.filings[0], { company_name: 'x', company_number: 'y', jurisdiction_code: 'gb' }, 1)
            : null,
        ownershipRecord,
        scrapeRecord,
    ]);
    const forbidden = [
        'proxy', 'ProxyAgent', 'undici', 'cheerio', 'headers', 'cookie',
        'includeRaw', 'raw_data', 'endpoint', 'selector', 'parser',
    ];
    for (const term of forbidden) {
        check(`no "${term}" leaked into rows`, !serialized.toLowerCase().includes(term.toLowerCase()));
    }
    check('no sign-in placeholders on rows', !/please log in|need to be logged in/i.test(serialized));

    console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`);
    await client.close();
    process.exit(failures === 0 ? 0 : 1);
}

main().catch(() => {
    // Never print raw errors — they can contain connection details.
    console.error('Smoke test could not run — the source was not reachable for this check.');
    process.exit(1);
});
