/**
 * Collection core for OpenCorporates public company data — lightweight
 * server-rendered page extraction with connection reuse, rotating residential
 * routing, and layered retries. Never logs raw errors: callers present
 * sanitized, user-facing messages only.
 *
 * Output values are the source's own published registry facts about companies,
 * officers, control statements, and filings.
 */

import { ProxyAgent, fetch as undiciFetch, type Dispatcher } from 'undici';
import * as cheerio from 'cheerio';
import type { AnyNode, Element as DomElement, Text as DomText } from 'domhandler';
import type {
    CompanyBranch,
    ControlMechanism,
    ControllingEntity,
    IndustryCode,
} from '../types.js';
import { LogMessages } from './actorLog.js';

export const SITE = 'https://opencorporates.com';

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

interface OpenCorporatesClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

/** Structured collection error — callers map the status to a fixed sentence. */
export class OpenCorporatesClientError extends Error {
    readonly statusCode?: number;

    constructor(message: string, statusCode?: number) {
        super(message);
        this.name = 'OpenCorporatesClientError';
        this.statusCode = statusCode;
    }
}

/* ── Public shapes ────────────────────────────────────────── */

export interface CompanyCard {
    company_name: string | null;
    company_number: string | null;
    company_url: string | null;
    jurisdiction_code: string | null;
    jurisdiction_name: string | null;
    company_status: string | null;
    registered_address: string | null;
    previous_names: string[];
}

export interface CompanyProfile extends CompanyCard {
    company_type: string | null;
    industry_codes: IndustryCode[];
    branches: CompanyBranch[];
    officers_count: number | null;
    former_officers_count: number | null;
    ubo_count: number | null;
    filings_count: number | null;
    registry_attributes: Record<string, string>;
}

export interface OfficerCard {
    officer_name: string | null;
    officer_url: string | null;
    officer_role: string | null;
    officer_status: string | null;
    company_name: string | null;
    company_number: string | null;
    company_url: string | null;
    jurisdiction_code: string | null;
    jurisdiction_name: string | null;
    appointed_on: string | null;
    resigned_on: string | null;
}

export interface FilingEntry {
    filing_date: string | null;
    filing_title: string | null;
    filing_description: string | null;
    filing_url: string | null;
}

export interface ControlStatementEntry {
    statement_date: string | null;
    description: string | null;
    mechanisms: string[];
    statement_url: string | null;
}

export interface StatementDetail {
    statement_url: string | null;
    control_level: string | null;
    mechanisms: ControlMechanism[];
    controlling_entities: ControllingEntity[];
    subject_company_number: string | null;
    subject_jurisdiction_code: string | null;
    notified_on: string | null;
    ceased_on: string | null;
    is_ultimate_beneficial_owner: boolean | null;
}

export interface SearchPage<T> {
    items: T[];
    hasMore: boolean;
    totalReported: number | null;
}

export interface CompanySearchQuery {
    keyword: string;
    jurisdictionCode?: string;
    companyType?: string;
    status?: 'all' | 'active' | 'inactive';
    sort?: 'name' | 'oldest' | 'newest';
    page?: number;
}

export interface OfficerSearchQuery {
    keyword: string;
    jurisdictionCode?: string;
    status?: 'all' | 'active' | 'inactive';
    page?: number;
}

/* ── Small value helpers ──────────────────────────────────── */

/** Values that are machine serialisations rather than published readable text. */
const SERIALIZED_VALUE = /=>|%\{|\{[a-z_]+:\s/;

export function clean(value: string | null | undefined): string | null {
    const text = (value ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return null;
    // A few registers publish raw serialised structures in place of readable
    // text; those are never useful in a dataset row, so they are dropped.
    return SERIALIZED_VALUE.test(text) ? null : text;
}

function num(value: string | null | undefined): number | null {
    if (!value) return null;
    const parsed = Number.parseInt(value.replace(/[^\d]/g, ''), 10);
    return Number.isFinite(parsed) ? parsed : null;
}

/** True when a value is a placeholder for data behind a sign-in wall. */
function isGated(value: string): boolean {
    return /please log in|need to be logged in|sign in to (view|see)|log in to (view|see)/i.test(value);
}

/** Split `/companies/gb/00445790` into its jurisdiction and number. */
export function splitCompanyPath(path: string): { jurisdictionCode: string | null; companyNumber: string | null } {
    const match = path.match(/\/companies\/([a-z0-9_]+)\/([^/?#]+)/i);
    if (!match) return { jurisdictionCode: null, companyNumber: null };
    return { jurisdictionCode: match[1].toLowerCase(), companyNumber: decodeURIComponent(match[2]) };
}

export function companyUrlFor(jurisdictionCode: string | null, companyNumber: string | null): string {
    if (!jurisdictionCode || !companyNumber) return SITE;
    return `${SITE}/companies/${jurisdictionCode}/${encodeURIComponent(companyNumber)}`;
}

export function statementsUrlFor(jurisdictionCode: string | null, companyNumber: string | null): string {
    return `${companyUrlFor(jurisdictionCode, companyNumber)}/statements`;
}

/** Turn a flag link's title into the human jurisdiction label. */
function jurisdictionNameFromTitle(title: string | null | undefined): string | null {
    if (!title) return null;
    const match = title.match(/^free and open data on (.+?) companies?$/i);
    return clean(match ? match[1].replace(/\s*\(?company\)?$/i, '') : null);
}


/* ── Parsers ──────────────────────────────────────────────── */

type Loaded = ReturnType<typeof cheerio.load>;
type El = ReturnType<Loaded>;

/** Total result count the source reports for a search page. */
export function parseTotalReported(html: string, unit: 'companies' | 'officers'): number | null {
    const text = html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
    const match = text.match(new RegExp(`([\\d,]{1,15})\\s+${unit}\\b`, 'i'));
    return match ? num(match[1]) : null;
}

/** True when the page offers a link to the next results page. */
export function hasNextPage(html: string, page: number): boolean {
    return new RegExp(`(?:page=|&amp;page=)${page + 1}\\b`).test(html);
}

function previousNamesFrom(text: string | null): string[] {
    if (!text) return [];
    const body = text.replace(/^previously\s*\/?\s*alternatively known as\s*/i, '').trim();
    return body ? [body] : [];
}

function jurisdictionOf(scope: El): { code: string | null; name: string | null } {
    const flag = scope.find('a.jurisdiction_filter').first();
    const href = flag.attr('href') ?? '';
    const match = href.match(/\/companies\/([a-z0-9_]+)\b/i);
    return {
        code: match ? match[1].toLowerCase() : null,
        name: jurisdictionNameFromTitle(flag.attr('title')),
    };
}

/** One row per company on a company search page. */
export function parseCompanyCards(html: string): CompanyCard[] {
    const $ = cheerio.load(html);
    const cards: CompanyCard[] = [];

    $('li.search-result.company').each((_, node) => {
        const $li = $(node);
        const nameLink = $li.find('a.company_search_result').first();
        if (!nameLink.length) return;

        const href = nameLink.attr('href') ?? '';
        const { jurisdictionCode, companyNumber } = splitCompanyPath(href);
        const jurisdiction = jurisdictionOf($li);
        const statusLabel = clean($li.find('span.status.label').first().text());
        const rowClass = $li.attr('class') ?? '';

        cards.push({
            company_name: clean(nameLink.text()),
            company_number: companyNumber,
            company_url: href ? `${SITE}${href}` : null,
            jurisdiction_code: jurisdictionCode ?? jurisdiction.code,
            jurisdiction_name: jurisdiction.name,
            company_status: statusLabel ?? (/inactive/i.test(rowClass) ? 'Inactive' : 'Active'),
            registered_address: clean($li.find('span.address').first().text()),
            previous_names: previousNamesFrom(clean($li.find('span.slight_highlight').first().text())),
        });
    });

    return cards;
}

/** Text sitting between the officer name and the jurisdiction flag. */
function officerRoleFrom($: Loaded, officerAnchor: El): string | null {
    const start = officerAnchor.get(0);
    if (!start) return null;

    let node: AnyNode | null = start.nextSibling;
    let text = '';
    while (node) {
        if (node.type === 'tag' && $(node).hasClass('jurisdiction_filter')) break;
        if (node.type === 'text') text += node.data;
        node = node.nextSibling;
    }

    // The published sentence ends the role with a comma before the flag link.
    const role = clean(text)?.replace(/^[,\s]+/, '').replace(/[,\s]+$/, '');
    return role || null;
}

/** Parenthetical `(Jurisdiction, dates)` that follows the company in an officer row. */
function officerTailFrom($: Loaded, companyLink: El): string {
    const start = companyLink.get(0);
    if (!start) return '';
    let node: AnyNode | null = start.nextSibling;
    let text = '';
    while (node) {
        if (node.type === 'text') text += node.data;
        else if (node.type === 'tag' && $(node).hasClass('company')) break;
        node = node.nextSibling;
    }
    return text;
}

/** One row per person on an officer search page. */
export function parseOfficerCards(html: string): OfficerCard[] {
    const $ = cheerio.load(html);
    const officers: OfficerCard[] = [];

    $('li').each((_, node) => {
        const $li = $(node);
        const $officer = $li.find('a.officer').first();
        if (!$officer.length) return;

        const officerHref = $officer.attr('href') ?? '';
        const $company = $li.find('a.company').first();
        const companyHref = $company.attr('href') ?? '';
        const { jurisdictionCode, companyNumber } = splitCompanyPath(companyHref);
        const jurisdiction = jurisdictionOf($li);

        const tail = officerTailFrom($, $company);
        const inner = tail.replace(/^\s*\(/, '');
        const commaIndex = inner.indexOf(',');
        const jurisdictionName = clean(commaIndex >= 0 ? inner.slice(0, commaIndex) : inner);

        officers.push({
            officer_name: clean($officer.text()),
            officer_url: officerHref ? `${SITE}${officerHref}` : null,
            officer_role: officerRoleFrom($, $officer),
            officer_status: $officer.hasClass('inactive') ? 'inactive' : 'active',
            company_name: clean($company.text()),
            company_number: companyNumber,
            company_url: companyHref ? `${SITE}${companyHref}` : null,
            jurisdiction_code: jurisdictionCode ?? jurisdiction.code,
            jurisdiction_name: jurisdictionName ?? jurisdiction.name,
            appointed_on: clean($li.find('.start_date').first().text()),
            resigned_on: clean($li.find('.end_date').first().text()),
        });
    });

    return officers;
}

/* ── Company profile ──────────────────────────────────────── */

/**
 * Split a published value wherever the source breaks it — `<br>` and element
 * boundaries — so multi-line addresses, previous names, and code lists stay
 * separate instead of running together.
 */
function splitOnBreaks($dd: El): string[] {
    const segments: string[] = [];
    let current = '';

    const flush = (): void => {
        const text = clean(current);
        if (text) segments.push(text);
        current = '';
    };

    const walk = (node: AnyNode): void => {
        if (node.type === 'text') {
            current += (node as DomText).data;
            return;
        }

        const element = node as DomElement;
        const isBreak = element.type === 'tag' && (element.name ?? '').toLowerCase() === 'br';
        if (isBreak) {
            flush();
            return;
        }

        const children = (element as DomElement).childNodes ?? [];
        if (element.type === 'tag') flush();
        for (const child of children) walk(child);
        if (element.type === 'tag') flush();
    };

    const root = $dd.get(0) as DomElement | undefined;
    if (root) {
        for (const child of root.childNodes ?? []) walk(child);
    }
    flush();

    return [...new Set(segments)];
}

/** Multi-valued labels are published as separate fragments; keep them apart. */
function listValues($: Loaded, $dd: El): string[] {
    const parts = splitOnBreaks($dd);
    if (parts.length > 1) return parts;

    const children = $dd
        .children('span, li, div, a')
        .map((_, el) => clean($(el).text()))
        .get()
        .filter((value): value is string => Boolean(value));
    const joined = children.join('');
    const whole = clean($dd.text()) ?? '';
    if (children.length > 1 && joined.length >= whole.length) return [...new Set(children)];

    return parts;
}

/** Industry codes are published as their own small table. */
function industryCodesFrom($: Loaded): IndustryCode[] {
    const codes: IndustryCode[] = [];
    $('table').each((_, table) => {
        const headers = $(table)
            .find('th')
            .map((_, th) => (clean($(th).text()) ?? '').toLowerCase())
            .get();
        if (!headers.includes('code') || !headers.includes('code scheme')) return;

        $(table)
            .find('tr')
            .each((__, tr) => {
                const cells = $(tr).children('td');
                if (cells.length < 3) return;
                const code = clean(cells.eq(0).text());
                const description = clean(cells.eq(1).text());
                const scheme = clean(cells.eq(2).text());
                if (!code && !description) return;
                codes.push({ code, description, scheme });
            });
    });
    return codes;
}

/** Out-of-jurisdiction registrations listed under the profile's Branches heading. */
function branchesFrom($: Loaded): CompanyBranch[] {
    const branches: CompanyBranch[] = [];

    $('h2, h3, h4').each((_, heading) => {
        const label = clean($(heading).text());
        if (!label || !/^branches$/i.test(label)) return;

        const wrapper = $(heading).nextAll('div.table-wrapper, table').first();
        if (!wrapper.length) return;
        const table = wrapper.is('table') ? wrapper : wrapper.find('table').first();

        table.find('tr').each((__, tr) => {
            const links = $(tr).find('a[href*="/companies/"]');
            if (links.length < 2) return;
            const companyLink = links.last();
            const href = companyLink.attr('href') ?? '';
            const { jurisdictionCode, companyNumber } = splitCompanyPath(href);
            if (!companyNumber) return;

            branches.push({
                company_name: clean(companyLink.text()),
                company_number: companyNumber,
                company_url: href ? `${SITE}${href}` : null,
                jurisdiction_code: jurisdictionCode,
                jurisdiction_name: jurisdictionNameFromTitle(links.first().attr('title')),
            });
        });
    });

    return branches;
}

/** Labels consumed into named fields, so they are not repeated as attributes. */
const PROFILE_LABELS = new Set([
    'company number',
    'status',
    'company type',
    'jurisdiction',
    'registered address',
    'previous names',
    'industry codes',
    'incorporation date',
    'dissolution date',
    'directors / officers',
    'inactive directors / officers',
    'ultimate beneficial owners',
    'filings',
]);

export function parseCompanyProfile(html: string, jurisdictionCode: string, companyNumber: string): CompanyProfile {
    const $ = cheerio.load(html);

    const attributes = new Map<string, string>();
    const listAttributes = new Map<string, string[]>();
    const counts = new Map<string, number>();

    $('dt').each((_, dt) => {
        const label = clean($(dt).text()) ?? '';
        const $dd = $(dt).next('dd');
        if (!label || !$dd.length) return;

        const parts = splitOnBreaks($dd);
        const rawValue = parts.length ? parts.join(', ') : null;
        const key = label.toLowerCase();

        // Data behind a sign-in wall is skipped — except for the published
        // counts the source states in the same sentence.
        if (!rawValue || isGated(rawValue)) {
            const count = num(rawValue);
            if (count !== null) counts.set(key, count);
            return;
        }

        if (/previous names/i.test(label)) listAttributes.set(key, listValues($, $dd));
        attributes.set(label, rawValue);
    });

    const heading = clean($('h1').first().text());
    const profile: CompanyProfile = {
        company_name: heading,
        company_number: clean(attributes.get('Company Number') ?? companyNumber) ?? companyNumber,
        company_url: companyUrlFor(jurisdictionCode, companyNumber),
        jurisdiction_code: jurisdictionCode,
        jurisdiction_name: clean(attributes.get('Jurisdiction')),
        company_status: clean(attributes.get('Status')),
        registered_address: clean(attributes.get('Registered Address')),
        previous_names: listAttributes.get('previous names') ?? [],
        company_type: clean(attributes.get('Company Type')),
        industry_codes: industryCodesFrom($),
        branches: branchesFrom($),
        officers_count: counts.get('directors / officers') ?? null,
        former_officers_count: counts.get('inactive directors / officers') ?? null,
        ubo_count: counts.get('ultimate beneficial owners') ?? null,
        filings_count: counts.get('filings') ?? null,
        registry_attributes: {},
    };

    const extra: Record<string, string> = {};
    for (const [label, value] of attributes) {
        if (!PROFILE_LABELS.has(label.toLowerCase())) extra[label] = value;
    }
    profile.registry_attributes = extra;

    return profile;
}



/* ── Filings, control statements, statement details ───────── */

function tableHeaders($: Loaded, table: AnyNode): string[] {
    return $(table)
        .find('th')
        .map((_, th) => (clean($(th).text()) ?? '').toLowerCase())
        .get();
}

/** Filing rows published on a company's statements view. */
export function parseFilings(html: string): FilingEntry[] {
    const $ = cheerio.load(html);
    const filings: FilingEntry[] = [];

    $('table').each((_, table) => {
        if (!tableHeaders($, table).includes('filing date')) return;

        $(table)
            .find('tr')
            .each((__, tr) => {
                const cells = $(tr).children('td');
                if (cells.length < 3) return;

                const filingDate = clean(cells.eq(0).text());
                const title = clean(cells.eq(1).text());
                const description = clean(cells.eq(2).text());
                if (!filingDate && !title) return;

                const href = $(tr).find('a[href^="/statements/"]').first().attr('href') ?? null;
                filings.push({
                    filing_date: filingDate,
                    filing_title: title,
                    filing_description: description,
                    filing_url: href ? `${SITE}${href}` : null,
                });
            });
    });

    return filings;
}

/** Control (ownership) statement rows published on a company's statements view. */
export function parseControlStatements(html: string): ControlStatementEntry[] {
    const $ = cheerio.load(html);
    const statements: ControlStatementEntry[] = [];

    $('table').each((_, table) => {
        if (!tableHeaders($, table).includes('mechanisms')) return;

        $(table)
            .find('tr')
            .each((__, tr) => {
                const cells = $(tr).children('td');
                if (cells.length < 3) return;

                const date = clean(cells.eq(0).text());
                const description = clean(cells.eq(1).text());
                const mechanisms = (clean(cells.eq(2).text()) ?? '')
                    .split(/\s*,\s*/)
                    .map((part) => part.trim())
                    .filter(Boolean);
                if (!date && !description) return;

                const href = $(tr).find('a[href^="/statements/"]').first().attr('href') ?? null;
                statements.push({
                    statement_date: date,
                    description,
                    mechanisms,
                    statement_url: href ? `${SITE}${href}` : null,
                });
            });
    });

    return statements;
}

/** "See all (n records)" links that expand a statement list beyond the preview. */
export function discoverStatementListPaths(html: string): string[] {
    const $ = cheerio.load(html);
    const paths = new Set<string>();

    $('a[href]').each((_, el) => {
        const href = $(el).attr('href') ?? '';
        if (!/\/statements\//.test(href)) return;
        if (/\/statements\/\d+$/.test(href)) return;
        paths.add(href.split('?')[0]);
    });

    return [...paths];
}

/** Flatten the profile-style key/value rows of a statement page into a map. */
function statementPairs($: Loaded): Map<string, string> {
    const pairs = new Map<string, string>();

    $('tr').each((_, tr) => {
        const cells = $(tr).children('td');
        if (cells.length !== 2) return;

        const name = cells.eq(0).find('a[name]').first().attr('name');
        if (!name) return;
        // Container rows hold nested tables; only leaves carry values.
        if (cells.eq(1).find('table').length) return;

        const value = clean(cells.eq(1).text());
        if (value) pairs.set(name, value);
    });

    return pairs;
}

function nestedValue(pairs: Map<string, string>, prefix: string, suffix: string): string | null {
    return pairs.get(`${prefix}${suffix}`) ?? pairs.get(`${prefix}all_attributes__${suffix}`) ?? null;
}

function composeDate(year: string | null, month: string | null, day: string | null): string | null {
    if (!year) return null;
    const pad = (value: string) => value.padStart(2, '0');
    if (month && day) return `${year}-${pad(month)}-${pad(day)}`;
    if (month) return `${year}-${pad(month)}`;
    return year;
}

function entitiesFrom(pairs: Map<string, string>): ControllingEntity[] {
    const indices = new Set<number>();
    for (const key of pairs.keys()) {
        const match = key.match(/^controlling_entities__(\d+)__/);
        if (match) indices.add(Number(match[1]));
    }

    return [...indices]
        .sort((a, b) => a - b)
        .map((index) => {
            const prefix = `controlling_entities__${index}__entity_properties__`;
            const address = [
                nestedValue(pairs, prefix, 'registered_address__street_address'),
                nestedValue(pairs, prefix, 'registered_address__locality'),
                nestedValue(pairs, prefix, 'registered_address__postal_code'),
                nestedValue(pairs, prefix, 'registered_address__country'),
            ]
                .filter((part): part is string => Boolean(part))
                .join(', ');

            return {
                name: nestedValue(pairs, prefix, 'name'),
                entity_type: pairs.get(`controlling_entities__${index}__entity_type`) ?? null,
                jurisdiction: nestedValue(pairs, prefix, 'jurisdiction'),
                company_number: nestedValue(pairs, prefix, 'company_number'),
                company_type: nestedValue(pairs, prefix, 'company_type'),
                nationality: nestedValue(pairs, prefix, 'nationality'),
                country_of_residence: nestedValue(pairs, prefix, 'country_of_residence'),
                date_of_birth: composeDate(
                    nestedValue(pairs, prefix, 'date_of_birth__year'),
                    nestedValue(pairs, prefix, 'date_of_birth__month'),
                    nestedValue(pairs, prefix, 'date_of_birth__day'),
                ),
                address: address || null,
            };
        })
        .filter((entity) => Boolean(entity.name || entity.company_number));
}

function mechanismsFrom(pairs: Map<string, string>): ControlMechanism[] {
    const indices = new Set<number>();
    for (const key of pairs.keys()) {
        const match = key.match(/^control_mechanisms__(\d+)__/);
        if (match) indices.add(Number(match[1]));
    }

    return [...indices]
        .sort((a, b) => a - b)
        .map((index) => {
            const prefix = `control_mechanisms__${index}__`;
            const shares = `${prefix}mechanism_properties__percentage_of_shares__`;
            const voting = `${prefix}mechanism_properties__voting_percentage__`;
            return {
                mechanism: pairs.get(`${prefix}mechanism_type`) ?? null,
                percentage_min: num(pairs.get(`${shares}minimum`) ?? pairs.get(`${voting}minimum`) ?? null),
                percentage_max: num(pairs.get(`${shares}maximum`) ?? pairs.get(`${voting}maximum`) ?? null),
                description: pairs.get(`${prefix}source_description`) ?? null,
            };
        })
        .filter((mechanism) => Boolean(mechanism.mechanism));
}

export function parseStatementDetail(html: string, statementUrl: string | null): StatementDetail {
    const $ = cheerio.load(html);
    const pairs = statementPairs($);

    const uboRaw = pairs.get('ultimate_beneficial_owner')?.toLowerCase();

    return {
        statement_url: statementUrl,
        control_level: pairs.get('control_level') ?? null,
        mechanisms: mechanismsFrom(pairs),
        controlling_entities: entitiesFrom(pairs),
        subject_company_number: pairs.get('subject_entity__entity_properties__company_number') ?? null,
        subject_jurisdiction_code: pairs.get('subject_entity__entity_properties__jurisdiction_code') ?? null,
        notified_on: pairs.get('other_attributes__notified_on') ?? null,
        ceased_on: pairs.get('other_attributes__ceased_on') ?? null,
        is_ultimate_beneficial_owner: uboRaw === 'true' ? true : uboRaw === 'false' ? false : null,
    };
}

/** Company name shown as the page heading. */
export function parseCompanyName(html: string): string | null {
    const $ = cheerio.load(html);
    return clean($('h1').first().text()) ?? clean($('title').first().text()?.split('::')[0] ?? null);
}

export interface OfficerPageProfile {
    officer_name: string | null;
    officer_url: string | null;
    officer_role: string | null;
    company_name: string | null;
    company_number: string | null;
    company_url: string | null;
    jurisdiction_code: string | null;
    jurisdiction_name: string | null;
}

/** The public facts on a person's page: who they are and which company. */
export function parseOfficerPage(html: string, url: string): OfficerPageProfile {
    const $ = cheerio.load(html);

    const companyLink = $('a[href*="/companies/"]')
        .filter((_, el) => Boolean(splitCompanyPath($(el).attr('href') ?? '').companyNumber))
        .first();
    const href = companyLink.attr('href') ?? '';
    const { jurisdictionCode, companyNumber } = splitCompanyPath(href);

    const fieldValue = (label: string): string | null => {
        let found: string | null = null;
        $('dt').each((_, dt) => {
            if ((clean($(dt).text()) ?? '').toLowerCase() === label) {
                found = clean($(dt).next('dd').text());
            }
        });
        return found;
    };

    return {
        officer_name: clean($('h1').first().text()),
        officer_url: url,
        officer_role: fieldValue('position'),
        company_name: fieldValue('company') ?? clean(companyLink.text()),
        company_number: companyNumber,
        company_url: href ? `${SITE}${href}` : null,
        jurisdiction_code: jurisdictionCode,
        jurisdiction_name: jurisdictionNameFromTitle(companyLink.attr('title')),
    };
}

function statementKey(statement: ControlStatementEntry): string {
    return statement.statement_url ?? `${statement.statement_date ?? ''}|${statement.description ?? ''}`;
}

/* ── Client ───────────────────────────────────────────────── */

const MAX_ATTEMPTS = 3;

/** Generous ceiling for the register; candidate-site probes opt into less. */
const DEFAULT_TIMEOUT_MS = 30_000;

/** Retry notices are rate-limited so one run never floods the log. */
const RETRY_LOG_INTERVAL_MS = 15_000;

function pause(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export class OpenCorporatesClient {
    private readonly getProxyUrl: () => Promise<string | undefined>;
    private readonly log: (message: string) => void;
    /** One warmed connection pool per rotating route; every feature reuses them. */
    private readonly agents = new Map<string, ProxyAgent>();
    private warmedUp = false;
    private lastRetryLogAt = 0;

    constructor(options: OpenCorporatesClientOptions) {
        this.getProxyUrl = options.getProxyUrl;
        this.log = options.log;
    }

    private headers(accept?: string): Record<string, string> {
        return {
            'user-agent': BROWSERS[Math.floor(Math.random() * BROWSERS.length)],
            accept: accept ?? 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
            'accept-language': 'en-US,en;q=0.9',
        };
    }

    private dispatcherFor(proxyUrl: string | undefined): Dispatcher | undefined {
        if (!proxyUrl) return undefined;
        const cached = this.agents.get(proxyUrl);
        if (cached) return cached;
        const agent = new ProxyAgent({ uri: proxyUrl, requestTls: { rejectUnauthorized: false } });
        this.agents.set(proxyUrl, agent);
        return agent;
    }

    private async request(
        pathOrUrl: string,
        attempt = 0,
        accept?: string,
        timeoutMs = DEFAULT_TIMEOUT_MS,
    ): Promise<{ status: number; body: string }> {
        const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${SITE}${pathOrUrl}`;
        let dispatcher: Dispatcher | undefined;
        try {
            dispatcher = this.dispatcherFor(await this.getProxyUrl());
        } catch {
            dispatcher = undefined;
        }

        try {
            const response = await undiciFetch(url, {
                dispatcher,
                redirect: 'follow',
                headers: this.headers(accept),
                signal: AbortSignal.timeout(timeoutMs),
            });
            const body = await response.text();

            if ((response.status === 429 || response.status >= 500) && attempt + 1 < MAX_ATTEMPTS) {
                this.logRetry();
                await pause(700 * (attempt + 1));
                return this.request(pathOrUrl, attempt + 1, accept, timeoutMs);
            }

            return { status: response.status, body };
        } catch {
            if (attempt + 1 < MAX_ATTEMPTS) {
                this.logRetry();
                await pause(800 * (attempt + 1));
                return this.request(pathOrUrl, attempt + 1, accept, timeoutMs);
            }
            throw new OpenCorporatesClientError('Request failed');
        }
    }

    /**
     * Transient hiccups are common while probing candidate sites, so the notice
     * is rate-limited — the run log stays readable instead of repeating it for
     * every retry.
     */
    private logRetry(): void {
        const now = Date.now();
        if (now - this.lastRetryLogAt < RETRY_LOG_INTERVAL_MS) return;
        this.lastRetryLogAt = now;
        this.log(LogMessages.requestRetry);
    }

    /* ── Searches ─────────────────────────────────────────── */

    private buildCompanySearchPath(query: CompanySearchQuery): string {
        const params = new URLSearchParams();
        params.set('utf8', '✓');
        if (query.keyword) params.set('q', query.keyword);
        if (query.jurisdictionCode) params.set('jurisdiction_code', query.jurisdictionCode);
        if (query.companyType) params.set('company_type', query.companyType);
        if (query.status === 'active') params.set('inactive', 'false');
        if (query.status === 'inactive') params.set('inactive', 'true');
        if (query.sort === 'oldest') params.set('order', 'incorporation_date-asc');
        if (query.sort === 'newest') params.set('order', 'incorporation_date');

        const page = Math.max(1, query.page ?? 1);
        if (page > 1) params.set('page', String(page));
        return `/companies?${params.toString()}`;
    }

    private buildOfficerSearchPath(query: OfficerSearchQuery): string {
        const params = new URLSearchParams();
        params.set('utf8', '✓');
        if (query.keyword) params.set('q', query.keyword);
        if (query.jurisdictionCode) params.set('jurisdiction_code', query.jurisdictionCode);
        if (query.status === 'active') params.set('inactive', 'false');
        if (query.status === 'inactive') params.set('inactive', 'true');

        const page = Math.max(1, query.page ?? 1);
        if (page > 1) params.set('page', String(page));
        return `/officers?${params.toString()}`;
    }

    async searchCompanies(query: CompanySearchQuery): Promise<SearchPage<CompanyCard>> {
        const page = Math.max(1, query.page ?? 1);
        const { status, body } = await this.request(this.buildCompanySearchPath(query));
        if (status === 404) return { items: [], hasMore: false, totalReported: null };
        if (status >= 400) throw new OpenCorporatesClientError('Unexpected response from the source', status);

        const items = parseCompanyCards(body);
        return {
            items,
            hasMore: items.length > 0 && hasNextPage(body, page),
            totalReported: parseTotalReported(body, 'companies'),
        };
    }

    async searchOfficers(query: OfficerSearchQuery): Promise<SearchPage<OfficerCard>> {
        const page = Math.max(1, query.page ?? 1);
        const { status, body } = await this.request(this.buildOfficerSearchPath(query));
        if (status === 404) return { items: [], hasMore: false, totalReported: null };
        if (status >= 400) throw new OpenCorporatesClientError('Unexpected response from the source', status);

        const items = parseOfficerCards(body);
        return {
            items,
            hasMore: items.length > 0 && hasNextPage(body, page),
            totalReported: parseTotalReported(body, 'officers'),
        };
    }

    /* ── Company-level reads ──────────────────────────────── */

    async getCompanyProfile(jurisdictionCode: string, companyNumber: string): Promise<CompanyProfile> {
        const path = `/companies/${jurisdictionCode}/${encodeURIComponent(companyNumber)}`;
        const { status, body } = await this.request(path);
        if (status === 404) throw new OpenCorporatesClientError('Company not found', 404);
        if (status >= 400) throw new OpenCorporatesClientError('Unexpected response from the source', status);
        return parseCompanyProfile(body, jurisdictionCode, companyNumber);
    }

    /** Filing rows for one company, newest first, 20 per page. */
    async getFilings(
        jurisdictionCode: string,
        companyNumber: string,
        options: { page?: number } = {},
    ): Promise<{ companyName: string | null; filings: FilingEntry[]; hasMore: boolean }> {
        const page = Math.max(1, options.page ?? 1);
        const path =
            `/companies/${jurisdictionCode}/${encodeURIComponent(companyNumber)}` +
            `/statements/filing_delegate?page=${page}`;
        const { status, body } = await this.request(path);
        if (status === 404) return { companyName: null, filings: [], hasMore: false };
        if (status >= 400) throw new OpenCorporatesClientError('Unexpected response from the source', status);

        const filings = parseFilings(body);
        return {
            companyName: parseCompanyName(body),
            filings,
            hasMore: filings.length > 0 && hasNextPage(body, page),
        };
    }

    /** Control (ownership) statements for one company, expanded up to `max`. */
    async getControlStatements(
        jurisdictionCode: string,
        companyNumber: string,
        options: { max?: number } = {},
    ): Promise<{ companyName: string | null; statements: ControlStatementEntry[] }> {
        const max = Math.max(1, options.max ?? 20);
        const path = `/companies/${jurisdictionCode}/${encodeURIComponent(companyNumber)}/statements`;
        const { status, body } = await this.request(path);
        if (status === 404) return { companyName: null, statements: [] };
        if (status >= 400) throw new OpenCorporatesClientError('Unexpected response from the source', status);

        const companyName = parseCompanyName(body);
        const statements = parseControlStatements(body);
        const seen = new Set(statements.map(statementKey));
        if (statements.length >= max) return { companyName, statements: statements.slice(0, max) };

        // The inline table is a preview; the same page links to the full list.
        for (const listPath of discoverStatementListPaths(body)) {
            if (statements.length >= max) break;
            const extra = await this.request(listPath).catch(() => null);
            if (!extra || extra.status >= 400) continue;

            for (const statement of parseControlStatements(extra.body)) {
                if (statements.length >= max) break;
                const key = statementKey(statement);
                if (seen.has(key)) continue;
                seen.add(key);
                statements.push(statement);
            }
        }

        return { companyName, statements: statements.slice(0, max) };
    }

    async getStatementDetail(statementId: string): Promise<StatementDetail> {
        const path = `/statements/${encodeURIComponent(statementId)}`;
        const { status, body } = await this.request(path);
        if (status === 404) throw new OpenCorporatesClientError('Ownership record not found', 404);
        if (status >= 400) throw new OpenCorporatesClientError('Unexpected response from the source', status);
        return parseStatementDetail(body, `${SITE}${path}`);
    }

    /** Public facts on a person's page. */
    async getOfficerPage(url: string): Promise<OfficerPageProfile> {
        const html = await this.fetchPublicPage(url);
        return parseOfficerPage(html, url);
    }

    /** Read any public page (used for company websites during lead enrichment). */
    async fetchPublicPage(url: string, options: { accept?: string; timeoutMs?: number } = {}): Promise<string> {
        const { status, body } = await this.request(url, 0, options.accept, options.timeoutMs);
        if (status >= 400) throw new OpenCorporatesClientError('Page unavailable', status);
        return body;
    }

    /**
     * Owner-only diagnostic: is the source reachable with the current route?
     * Never throws and never logs the route itself.
     */
    async probeConnection(): Promise<boolean> {
        try {
            // `attempt: 2` disables the retry ladder — a route check fails fast.
            const { status } = await this.request('/companies?q=registry', 2);
            return status < 500;
        } catch {
            return false;
        }
    }

    /** Release pooled connections once a run is finished. */
    async close(): Promise<void> {
        const agents = [...this.agents.values()];
        this.agents.clear();
        await Promise.all(agents.map((agent) => agent.close().catch(() => undefined)));
    }

    /** Establish a connection once; all features reuse it. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        await this.probeConnection();
        this.warmedUp = true;
    }
}

