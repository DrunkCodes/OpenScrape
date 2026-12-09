/**
 * UK company register collection core — lightweight server-rendered page
 * extraction with session reuse, country-targeted residential routing, and
 * layered fallbacks. Never logs raw errors: callers present sanitized,
 * user-facing messages only.
 *
 * Output values are the register's own published facts about companies,
 * officers, filings, charges, insolvency cases, and owners.
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';
import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';
import type {
    AccountingDates,
    ConfirmationStatementDates,
    InsolvencyPractitioner,
    PreviousName,
    SicEntry,
} from '../types.js';
import { LogMessages } from './actorLog.js';

const BASE = 'https://find-and-update.company-information.service.gov.uk';

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

interface CompaniesHouseClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

/** Structured collection error — callers map the status to a fixed sentence. */
export class CompaniesHouseClientError extends Error {
    readonly statusCode?: number;

    constructor(message: string, statusCode?: number) {
        super(message);
        this.name = 'CompaniesHouseClientError';
        this.statusCode = statusCode;
    }
}

export interface CompanyCard {
    company_number: string | null;
    company_name: string | null;
    company_status: string | null;
    company_type: string | null;
    incorporated_on: string | null;
    registered_office_address: string | null;
    country_of_registration: string | null;
    sic_codes: string[];
    previous_names: PreviousName[];
}

export interface CompanyProfile extends CompanyCard {
    nature_of_business: SicEntry[];
    accounts: AccountingDates;
    confirmation_statement: ConfirmationStatementDates;
    previous_name_periods: PreviousName[];
    has_charges: boolean | null;
    has_insolvency: boolean | null;
    has_ownership: boolean | null;
}

export interface OfficerEntry {
    officer_id: string | null;
    officer_name: string | null;
    officer_role: string | null;
    officer_status: string | null;
    officer_link: string | null;
    appointed_on: string | null;
    resigned_on: string | null;
    appointed_before: boolean;
    nationality: string | null;
    country_of_residence: string | null;
    occupation: string | null;
    date_of_birth: string | null;
    correspondence_address: string | null;
}

export interface FilingEntry {
    filing_date: string | null;
    filing_type: string | null;
    filing_description: string | null;
    filing_annotations: string[];
    filing_link: string | null;
    filing_pages: number | null;
}

export interface ChargeEntry {
    charge_code: string | null;
    charge_link: string | null;
    charge_created_on: string | null;
    charge_delivered_on: string | null;
    charge_status: string | null;
    charge_description: string | null;
    persons_entitled: string[];
}

export interface ChargesResult {
    companyName: string | null;
    total: number | null;
    outstanding: number | null;
    satisfied: number | null;
    partSatisfied: number | null;
    charges: ChargeEntry[];
    hasMore: boolean;
}

export interface InsolvencyCase {
    case_number: string | null;
    case_type: string | null;
    commencement_of_winding_up: string | null;
    dissolved_on: string | null;
    practitioners: InsolvencyPractitioner[];
}

export interface OwnershipEntry {
    owner_name: string | null;
    owner_kind: string | null;
    owner_status: string | null;
    natures_of_control: string[];
    notified_on: string | null;
    ceased_on: string | null;
    nationality: string | null;
    country_of_residence: string | null;
    date_of_birth: string | null;
    legal_form: string | null;
    legal_authority: string | null;
    place_registered: string | null;
    registration_number: string | null;
    correspondence_address: string | null;
    statement: string | null;
}

export interface SearchQuery {
    keyword: string;
    /** True when any structured filter is set — filters live on the advanced view. */
    useAdvanced: boolean;
    sicCodes?: string[];
    location?: string;
    status?: string;
    companyType?: string;
    nameExcludes?: string;
    incorporatedFrom?: string;
    incorporatedTo?: string;
    dissolvedFrom?: string;
    dissolvedTo?: string;
    page?: number;
}

export interface SearchPage {
    companies: CompanyCard[];
    hasMore: boolean;
    totalReported: number | null;
}

/* ── Small parsing helpers ────────────────────────────────── */

function clean(value: string | null | undefined): string | null {
    if (value == null) return null;
    const out = value.replace(/\s+/g, ' ').trim();
    return out ? out : null;
}

function textOf($: cheerio.CheerioAPI, node: AnyNode | null): string | null {
    if (!node) return null;
    return clean($(node).text());
}

/** Read a link's text without the screen-reader-only hints the register adds. */
function readableName(link: cheerio.Cheerio<AnyNode>): string | null {
    const clone = link.clone();
    clone.find('.govuk-visually-hidden').remove();
    return clean(clone.text()) ?? clean(link.text());
}

function num(value: string | null | undefined): number | null {
    if (value == null) return null;
    const match = String(value).replace(/,/g, '').match(/\d+/);
    return match ? Number.parseInt(match[0], 10) : null;
}

/** Registry jurisdiction implied by the company number prefix. */
export function jurisdictionFromNumber(companyNumber: string | null): string | null {
    if (!companyNumber) return null;
    const prefix = companyNumber.toUpperCase().replace(/[0-9]/g, '');

    // Northern Ireland: NI / NF / NC / NL / NA / NO / NP / NZ / R-series.
    if (/^(NI|NF|NC|NL|NA|NO|NP|NZ|R|RS|RC|RO)/.test(prefix)) return 'Northern Ireland';

    // Scotland: SC (companies), SO (LLPs), SL/SP/SA/SF/SZ and limited partnerships.
    if (/^(SC|SO|SL|SP|SA|SF|SZ|LP)/.test(prefix)) return 'Scotland';

    // Everything else (including OC — England and Wales LLPs).
    return 'England and Wales';
}

/** Split a YYYY-MM-DD value into register-style day/month/year parts. */
function splitDate(value?: string): { day: string; month: string; year: string } | null {
    if (!value || !value.trim()) return null;
    const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) return { year: match[1], month: match[2], day: match[3] };
    const loose = value.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (loose) return { year: loose[1], month: loose[2].padStart(2, '0'), day: loose[3].padStart(2, '0') };
    const yearOnly = value.trim().match(/^(\d{4})$/);
    if (yearOnly) return { year: yearOnly[1], month: '', day: '' };
    return null;
}

/** The company name shown on a company sub-page (officers, filings, charges…). */
export function parseCompanyName(html: string): string | null {
    const $ = cheerio.load(html);
    const description = $('meta[name="description"]').attr('content');
    if (description) {
        const match = description.match(/^(.+?)\s+[-–]\s+Free company information/i);
        if (match) return clean(match[1]);
    }

    const title = clean($('title').text());
    if (title) {
        const match = title.match(
            /^(.+?)\s+(?:overview|people|filing history|charges|insolvency|persons with significant control)\s*[-–]/i,
        );
        if (match) return clean(match[1]);
    }
    return null;
}

function companyNumberFromPath(href: string | undefined): string | null {
    if (!href) return null;
    const match = href.match(/\/company\/([A-Za-z0-9]{4,12})/);
    return match ? match[1].toUpperCase() : null;
}

/** Read a labelled value from a definition list inside a block. */
function fieldByLabel($: cheerio.CheerioAPI, block: cheerio.Cheerio<AnyNode>, label: string): string | null {
    let found: string | null = null;
    block.find('dt').each((_, dt) => {
        if (found) return;
        const $label = $(dt).clone();
        $label.find('span').remove();
        const text = clean($label.text());
        if (text && text.toLowerCase().startsWith(label.toLowerCase())) {
            const dd = $(dt).next('dd');
            if (dd.length) found = clean(dd.text());
        }
    });
    return found;
}

/**
 * Read the first value whose element id starts with `prefix` (optionally scoped
 * to a block). Label elements (ids ending in `-label-N`) are skipped so the
 * value element is returned rather than its caption.
 */
function idText($: cheerio.CheerioAPI, prefix: string, scope?: cheerio.Cheerio<AnyNode>): string | null {
    const root = (scope ?? $.root()) as cheerio.Cheerio<AnyNode>;
    for (const node of root.find(`[id^="${prefix}"]`).toArray()) {
        const id = $(node).attr('id') ?? '';
        if (id.includes('label')) continue;
        const text = clean($(node).text());
        if (text) return text;
    }
    return null;
}

/* ── Page parsers ─────────────────────────────────────────── */

export function parseSearchCards(html: string): CompanyCard[] {
    const $ = cheerio.load(html);
    const cards: CompanyCard[] = [];

    const listItems = $('#results li, ul.results-list li').toArray();
    for (const li of listItems) {
        const $li = $(li);
        if (!$li.hasClass('type-company')) continue;

        const link = $li.find('h3 a').first();
        const href = link.attr('href') ?? '';
        const companyNumber = companyNumberFromPath(href);
        if (!companyNumber) continue;

        let incorporatedOn: string | null = null;
        let companyStatus: string | null = null;
        let address: string | null = null;
        const previousNames: PreviousName[] = [];

        $li.children('p').each((_, p) => {
            const $p = $(p);
            const text = clean($p.text()) ?? '';
            const className = $p.attr('class') ?? '';

            if (/matching previous names/i.test(text)) {
                $p.find('span').each((__, span) => {
                    const name = clean($(span).text());
                    if (name) previousNames.push({ name, period: null });
                });
                if (!previousNames.length) {
                    const inline = clean(text.replace(/matching previous names:?/i, ''));
                    if (inline) previousNames.push({ name: inline, period: null });
                }
                return;
            }

            // Meta line: "00445790 - Incorporated on 27 November 1947",
            // "15296432 - Dissolved on 8 October 2024", or
            // "SC311560 - Incorporated on 7 November 2006 - In Administration".
            if (className) {
                const meta = text.match(/^([A-Za-z0-9]{4,12})\s*[-–]\s*(.+?)\s+on\s+(.+)$/);
                if (meta) {
                    const event = meta[2].trim();
                    const parts = (clean(meta[3]) ?? '').split(/\s+[-–]\s+/);
                    const value = clean((parts[0] ?? '').replace(/[.]$/, ''));
                    const trailer = parts.length > 1 ? clean(parts.slice(1).join(' - ')) : null;

                    if (/^incorporated$/i.test(event)) {
                        incorporatedOn = value;
                        if (trailer) companyStatus = trailer;
                    } else {
                        companyStatus = trailer ?? event.replace(/\b\w/g, (letter) => letter.toUpperCase());
                    }
                }
                return;
            }

            if (text) address = text;
        });

        cards.push({
            company_number: companyNumber,
            company_name: readableName(link),
            company_status: companyStatus,
            company_type: null,
            incorporated_on: incorporatedOn,
            registered_office_address: address,
            country_of_registration: jurisdictionFromNumber(companyNumber),
            sic_codes: [],
            previous_names: previousNames,
        });
    }

    return cards;
}

export function parseAdvancedRows(html: string): { companies: CompanyCard[]; totalReported: number | null } {
    const $ = cheerio.load(html);
    const companies: CompanyCard[] = [];

    const totalText = clean($('p.govuk-heading-m').first().text());
    const totalReported = totalText && /result/i.test(totalText) ? num(totalText) : null;

    $('table.govuk-table tbody tr').each((_, row) => {
        const $row = $(row);
        const link = $row.find('a[href^="/company/"]').first();
        const companyNumber = companyNumberFromPath(link.attr('href'));
        if (!companyNumber) return;

        const statusTag = $row.find('span[class*="font-weight-bold"]').first();
        let companyStatus = clean(statusTag.text());
        if (!companyStatus) companyStatus = clean($row.find('p span').first().text());

        let companyType: string | null = null;
        let incorporatedOn: string | null = null;
        let address: string | null = null;
        const sicCodes: string[] = [];

        $row.find('li').each((__, li) => {
            const text = clean($(li).text());
            if (!text) return;

            const sic = text.match(/^SIC codes?\s*[-–]\s*(.+)$/i);
            if (sic) {
                for (const code of sic[1].split(',')) {
                    const value = clean(code);
                    if (value) sicCodes.push(value);
                }
                return;
            }

            const incorporated = text.match(/^([A-Za-z0-9]{4,12})\s*[-–]\s*Incorporated on\s+(.+)$/);
            if (incorporated) {
                incorporatedOn = clean(incorporated[2]);
                return;
            }

            if (!companyType && text.length <= 80 && !/[,\d]/.test(text)) {
                companyType = text;
                return;
            }

            if (!address) address = text;
        });

        companies.push({
            company_number: companyNumber,
            company_name: readableName(link),
            company_status: companyStatus,
            company_type: companyType,
            incorporated_on: incorporatedOn,
            registered_office_address: address,
            country_of_registration: jurisdictionFromNumber(companyNumber),
            sic_codes: sicCodes,
            previous_names: [],
        });
    });

    return { companies, totalReported };
}

export function parseCompanyProfile(html: string, companyNumber: string): CompanyProfile {
    const $ = cheerio.load(html);

    const heading = $('h1.heading-xlarge').first().clone();
    heading.find('.govuk-visually-hidden').remove();
    const name = clean(heading.text())
        ?? clean($('title').text()?.replace(/\s+overview.*$/i, ''));

    const registeredOfficeAddress = idText($, 'roa-address')
        ?? fieldByLabel($, $.root(), 'Registered office address');
    const companyStatus = idText($, 'company-status')
        ?? fieldByLabel($, $.root(), 'Company status');
    const companyType = idText($, 'company-type-value')
        ?? fieldByLabel($, $.root(), 'Company type');
    const incorporatedOn = idText($, 'company-creation-date')
        ?? fieldByLabel($, $.root(), 'Incorporated on');

    /* Accounts + confirmation statement blocks (heading + strong values). */
    const accounts: AccountingDates = { next_made_up_to: null, next_due: null, last_made_up_to: null };
    const confirmationStatement: ConfirmationStatementDates = {
        next_statement_date: null,
        next_due: null,
        last_statement_date: null,
    };

    $('h2').each((_, h2) => {
        const heading = clean($(h2).text()) ?? '';
        const container = $(h2).parent();
        const paragraphs = container.find('p').toArray();

        if (/^accounts$/i.test(heading)) {
            for (const p of paragraphs) {
                const strongs = $(p).find('strong').toArray().map((s) => clean($(s).text()));
                const label = clean($(p).text()) ?? '';
                if (/next accounts made up to/i.test(label)) {
                    accounts.next_made_up_to = strongs[0] ?? null;
                    accounts.next_due = strongs[1] ?? null;
                } else if (/last accounts made up to/i.test(label)) {
                    accounts.last_made_up_to = strongs[0] ?? null;
                }
            }
        }

        if (/^confirmation statement$/i.test(heading)) {
            for (const p of paragraphs) {
                const strongs = $(p).find('strong').toArray().map((s) => clean($(s).text()));
                const label = clean($(p).text()) ?? '';
                if (/next statement date/i.test(label)) {
                    confirmationStatement.next_statement_date = strongs[0] ?? null;
                    confirmationStatement.next_due = strongs[1] ?? null;
                } else if (/last statement dated/i.test(label)) {
                    confirmationStatement.last_statement_date = strongs[0] ?? null;
                }
            }
        }
    });

    /* Nature of business — code plus description. */
    const natureOfBusiness: SicEntry[] = [];
    const sicHeading = $('#sic-title').first();
    if (sicHeading.length) {
        sicHeading.nextAll('ul').first().find('li').each((_, li) => {
            const text = clean($(li).text());
            if (!text) return;
            const match = text.match(/^([0-9]{4,5})\s*[-–]\s*(.*)$/);
            if (match) {
                natureOfBusiness.push({ code: match[1], description: clean(match[2]) });
            } else {
                natureOfBusiness.push({ code: null, description: text });
            }
        });
    }

    /* Previous names table — name plus the period it was used. */
    const previousNamePeriods: PreviousName[] = [];
    $('#previousNameTable tr').each((_, tr) => {
        const cells = $(tr).find('td').toArray();
        if (cells.length < 1) return;
        const previousName = clean($(cells[0]).text());
        if (!previousName) return;
        previousNamePeriods.push({
            name: previousName,
            period: cells[1] ? clean($(cells[1]).text()) : null,
        });
    });

    /* Which registry sections this company actually has. */
    const hrefs = $('a[href]').toArray().map((a) => $(a).attr('href') ?? '');
    const sectionLinks = new Set(
        hrefs
            .map((href) => {
                const match = href.match(/\/company\/[A-Za-z0-9]+\/([a-z-]+)/);
                return match ? match[1] : null;
            })
            .filter((value): value is string => Boolean(value)),
    );

    const sicCodes = natureOfBusiness
        .map((entry) => entry.code)
        .filter((code): code is string => Boolean(code));

    return {
        company_number: companyNumber.toUpperCase(),
        company_name: name,
        company_status: companyStatus,
        company_type: companyType,
        incorporated_on: incorporatedOn,
        registered_office_address: registeredOfficeAddress,
        country_of_registration: jurisdictionFromNumber(companyNumber),
        sic_codes: sicCodes,
        previous_names: previousNamePeriods,
        nature_of_business: natureOfBusiness,
        accounts,
        confirmation_statement: confirmationStatement,
        previous_name_periods: previousNamePeriods,
        has_charges: sectionLinks.has('charges') ? true : null,
        has_insolvency: sectionLinks.has('insolvency') ? true : null,
        has_ownership: sectionLinks.has('persons-with-significant-control') ? true : null,
    };
}

export function parseOfficers(html: string): OfficerEntry[] {
    const $ = cheerio.load(html);
    const officers: OfficerEntry[] = [];

    $('div[class^="appointment-"]').each((_, node) => {
        const $block = $(node);
        const className = $block.attr('class') ?? '';
        if (!/^appointment-\d+$/.test(className)) return;

        const nameLink = $block.find('[id^="officer-name-"] a').first();
        const name = clean(nameLink.text()) ?? idText($, 'officer-name-', $block);
        if (!name) return;

        const link = nameLink.attr('href');
        const statusTag = clean($block.find('span.status-tag').first().text());
        const resignedOn = idText($, 'officer-resigned-on-', $block)
            ?? fieldByLabel($, $block, 'Resigned on');
        const appointedBeforeRaw = idText($, 'officer-appointed-before', $block)
            ?? fieldByLabel($, $block, 'Appointed before');

        officers.push({
            officer_id: link ? (link.match(/\/officers\/([^/]+)\//)?.[1] ?? null) : null,
            officer_name: name,
            officer_role: idText($, 'officer-role-', $block) ?? fieldByLabel($, $block, 'Role'),
            officer_status: statusTag,
            officer_link: link ? `${BASE}${link}` : null,
            appointed_on: idText($, 'officer-appointed-on-', $block)
                ?? fieldByLabel($, $block, 'Appointed on'),
            resigned_on: resignedOn,
            appointed_before: Boolean(appointedBeforeRaw),
            nationality: idText($, 'officer-nationality-', $block)
                ?? fieldByLabel($, $block, 'Nationality'),
            country_of_residence: idText($, 'officer-country-of-residence-', $block)
                ?? fieldByLabel($, $block, 'Country of residence'),
            occupation: idText($, 'officer-occupation-', $block)
                ?? fieldByLabel($, $block, 'Occupation'),
            date_of_birth: idText($, 'officer-date-of-birth-', $block)
                ?? fieldByLabel($, $block, 'Date of birth'),
            correspondence_address: idText($, 'officer-address-value-', $block)
                ?? fieldByLabel($, $block, 'Correspondence address'),
        });
    });

    return officers;
}

export function parseFilingHistory(html: string): FilingEntry[] {
    const $ = cheerio.load(html);
    const filings: FilingEntry[] = [];

    $('#fhTable tr').each((_, row) => {
        const $row = $(row);
        const cells = $row.find('td').toArray();
        if (cells.length < 3) return;

        const filingDate = clean($(cells[0]).text());
        const filingType = clean($(cells[1]).text());
        const descriptionCell = $(cells[2]).clone();
        const annotations: string[] = [];
        descriptionCell.find('li').each((__, li) => {
            const text = clean($(li).text());
            if (text) annotations.push(text);
        });
        descriptionCell.find('ul').remove();
        const description = clean(descriptionCell.text());
        if (!filingDate && !description) return;

        const documentLink = cells[3] ? $(cells[3]).find('a[href]').first() : $();
        const href = documentLink.attr('href');
        const pagesText = cells[3] ? clean($(cells[3]).text()) : null;

        filings.push({
            filing_date: filingDate,
            filing_type: filingType,
            filing_description: description,
            filing_annotations: annotations,
            filing_link: href ? `${BASE}${href}` : null,
            filing_pages: pagesText ? num(pagesText.match(/\((\d+)\s+pages?\)/)?.[1] ?? null) : null,
        });
    });

    return filings;
}

export function parseCharges(html: string): ChargesResult {
    const $ = cheerio.load(html);
    const charges: ChargeEntry[] = [];

    const totalText = clean($('#company-mortgages').first().text());
    const breakdownText = clean($('#company-mortgages-breakdown').first().text());

    const breakdown = (label: string): number | null => {
        if (!breakdownText) return null;
        const match = breakdownText.match(new RegExp(`([\\d,]+)\\s*${label}`, 'i'));
        return match ? num(match[1]) : null;
    };

    $('#mortgage-content > div').each((_, node) => {
        const $block = $(node);
        const className = $block.attr('class') ?? '';
        if (!/^mortgage-\d+$/.test(className)) return;

        const heading = $block.find('a[id^="mortgage-heading-"]').first();
        const code = clean(heading.text());
        const href = heading.attr('href');
        if (!code) return;

        const personsEntitled: string[] = [];
        $block.find('ul[id^="persons-entitled-"] li').each((__, li) => {
            const person = clean($(li).text());
            if (person) personsEntitled.push(person);
        });

        charges.push({
            charge_code: code,
            charge_link: href ? `${BASE}${href}` : null,
            charge_created_on: idText($, 'mortgage-created-on-', $block) ?? fieldByLabel($, $block, 'Created'),
            charge_delivered_on: idText($, 'mortgage-delivered-on-', $block) ?? fieldByLabel($, $block, 'Delivered'),
            charge_status: idText($, 'mortgage-status-', $block) ?? fieldByLabel($, $block, 'Status'),
            charge_description: idText($, 'mortgage-particulars-', $block)
                ?? (() => {
                    const label = $block.find('h3[id^="mortgage-particulars-label-"]').first();
                    return label.length ? textOf($, label.next('p').get(0) ?? null) : null;
                })(),
            persons_entitled: personsEntitled,
        });
    });

    return {
        companyName: parseCompanyName(html),
        total: totalText ? num(totalText) : (charges.length || null),
        outstanding: breakdown('outstanding'),
        satisfied: breakdown('satisfied'),
        partSatisfied: breakdown('part satisfied'),
        charges,
        hasMore: /govuk-pagination__next/.test(html),
    };
}

export function parseInsolvency(html: string): InsolvencyCase[] {
    const $ = cheerio.load(html);
    const cases: InsolvencyCase[] = [];

    $('[id^="case-"]').each((_, node) => {
        const id = $(node).attr('id') ?? '';
        const indexMatch = id.match(/^case-(\d+)$/);
        if (!indexMatch) return;
        const index = indexMatch[1];

        const heading = clean($(node).text()) ?? '';
        const typeMatch = heading.match(/case number\s*([\w/-]+)\s*[—–-]\s*(.+)$/i);
        const caseNumber = typeMatch ? typeMatch[1] : id.replace(/^case-/, '');
        const caseType = typeMatch ? clean(typeMatch[2]) : null;

        const practitioners: InsolvencyPractitioner[] = [];
        const practitionerIndexes = new Set<string>();
        $(`[id^="case_${index}_practitioner_"]`).each((__, node2) => {
            const match = ($(node2).attr('id') ?? '').match(
                new RegExp(`^case_${index}_practitioner_(\\d+)_`),
            );
            if (match) practitionerIndexes.add(match[1]);
        });

        for (const practitionerIndex of [...practitionerIndexes].sort()) {
            const prefix = `case_${index}_practitioner_${practitionerIndex}_`;
            const nameCell = $(`#${prefix}name`).first();
            practitioners.push({
                role: clean($(`#${prefix}role`).first().text()),
                name: clean(nameCell.clone().find('span').remove().end().text()) ?? clean(nameCell.text()),
                address: clean($(`#${prefix}address`).first().text()),
                appointed_on: clean($(`#${prefix}appointed_on`).first().text()),
                ceased_to_act_on: clean($(`#${prefix}ceased_to_act_on`).first().text()),
            });
        }

        cases.push({
            case_number: clean(caseNumber),
            case_type: caseType,
            commencement_of_winding_up: clean($(`#wound-up-on_date_${index}`).first().text()),
            dissolved_on: clean($(`#dissolved-on_date_${index}`).first().text()),
            practitioners,
        });
    });

    return cases;
}

export function parseOwnership(html: string): OwnershipEntry[] {
    const $ = cheerio.load(html);
    const owners: OwnershipEntry[] = [];

    $('div[class^="appointment-"]').each((_, node) => {
        const $block = $(node);
        const className = $block.attr('class') ?? '';
        if (!/^appointment-\d+$/.test(className)) return;

        const statement = idText($, 'psc-statement-', $block);
        const name = idText($, 'psc-name-', $block);
        if (!statement && !name) return;

        const statusTag = clean($block.find('span.status-tag').first().text());

        /* Nature of control sits in a list under its own heading. */
        const naturesOfControl: string[] = [];
        $block.find('h3, h2, dt').each((__, headingNode) => {
            const headingText = clean($(headingNode).text()) ?? '';
            if (!/nature of control/i.test(headingText)) return;
            const list = $(headingNode).nextAll('ul').first();
            list.find('li').each((___, li) => {
                const value = clean($(li).text());
                if (value && !naturesOfControl.includes(value)) naturesOfControl.push(value);
            });
        });
        if (!naturesOfControl.length) {
            $block.find('ul[id^="psc-natures-of-control-"] li').each((__, li) => {
                const value = clean($(li).text());
                if (value && !naturesOfControl.includes(value)) naturesOfControl.push(value);
            });
        }

        const legalForm = idText($, 'psc-legal-form-', $block) ?? fieldByLabel($, $block, 'Legal form');
        const nationality = idText($, 'psc-nationality-', $block) ?? fieldByLabel($, $block, 'Nationality');

        let ownerKind = idText($, 'psc-kind-', $block);
        if (!ownerKind) {
            if (statement) ownerKind = 'statement';
            else if (legalForm) ownerKind = 'corporate-entity';
            else if (nationality) ownerKind = 'individual';
            else ownerKind = null;
        }

        owners.push({
            owner_name: statement ? null : name,
            owner_kind: ownerKind,
            owner_status: statusTag ?? (statement ? clean($block.find('span').first().text()) : null),
            natures_of_control: naturesOfControl,
            notified_on: idText($, 'psc-notified-on-', $block)
                ?? idText($, 'psc-statement-notified-on-', $block)
                ?? fieldByLabel($, $block, 'Notified on'),
            ceased_on: idText($, 'psc-ceased-on-', $block) ?? fieldByLabel($, $block, 'Ceased on'),
            nationality: statement ? null : nationality,
            country_of_residence: statement
                ? null
                : idText($, 'psc-country-of-residence-', $block) ?? fieldByLabel($, $block, 'Country of residence'),
            date_of_birth: statement
                ? null
                : idText($, 'psc-date-of-birth-', $block) ?? fieldByLabel($, $block, 'Date of birth'),
            legal_form: statement ? null : legalForm,
            legal_authority: statement
                ? null
                : idText($, 'psc-legal-authority-', $block) ?? fieldByLabel($, $block, 'Governing law'),
            place_registered: statement
                ? null
                : idText($, 'psc-place-registered-', $block) ?? fieldByLabel($, $block, 'Place registered'),
            registration_number: statement
                ? null
                : idText($, 'psc-registration-number-', $block) ?? fieldByLabel($, $block, 'Registration number'),
            correspondence_address: statement
                ? null
                : idText($, 'psc-address-value-', $block) ?? fieldByLabel($, $block, 'Correspondence address'),
            statement,
        });
    });

    return owners;
}

/* ── Client ───────────────────────────────────────────────── */

export class CompaniesHouseClient {
    private readonly getProxyUrl: () => Promise<string | undefined>;
    private readonly log: (message: string) => void;
    private warmedUp = false;
    private readonly dispatchers = new Map<string, ProxyAgent>();

    constructor(opts: CompaniesHouseClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    private async dispatcherFor(proxyUrl: string | undefined): Promise<ProxyAgent | undefined> {
        if (!proxyUrl) return undefined;
        const cached = this.dispatchers.get(proxyUrl);
        if (cached) return cached;
        const agent = new ProxyAgent(proxyUrl);
        this.dispatchers.set(proxyUrl, agent);
        return agent;
    }

    private async request(
        path: string,
        attempt = 0,
        accept?: string,
        timeoutMs = 30_000,
    ): Promise<{ status: number; body: string }> {
        const proxyUrl = await this.getProxyUrl().catch(() => undefined);
        const dispatcher = await this.dispatcherFor(proxyUrl).catch(() => undefined);
        const url = path.startsWith('http') ? path : `${BASE}${path}`;

        let response;
        try {
            response = await undiciFetch(url, {
                dispatcher,
                redirect: 'follow',
                headers: {
                    'User-Agent': BROWSERS[Math.floor(Math.random() * BROWSERS.length)],
                    Accept: accept ?? 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'en-GB,en;q=0.9',
                    'Upgrade-Insecure-Requests': '1',
                    'Cache-Control': 'no-cache',
                },
                signal: AbortSignal.timeout(timeoutMs),
            });
        } catch (error) {
            if (attempt < 2) {
                await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
                return this.request(path, attempt + 1, accept, timeoutMs);
            }
            throw error instanceof Error ? error : new CompaniesHouseClientError('Request failed');
        }

        const status = response.status;
        const body = await response.text().catch(() => '');

        // A fresh route helps when a single exit node gets throttled.
        if ((status === 429 || status === 502 || status === 503 || status === 504) && attempt < 2) {
            this.log(LogMessages.requestRetry);
            await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
            return this.request(path, attempt + 1, accept, timeoutMs);
        }

        return { status, body };
    }

    /**
     * Fetch a company's own public page. Used only by the additive lead-details
     * step, which never affects the company row itself.
     */
    async fetchPublicPage(url: string, options: { accept?: string; timeoutMs?: number } = {}): Promise<string> {
        const { status, body } = await this.request(url, 0, options.accept, options.timeoutMs);
        if (status >= 400) throw new CompaniesHouseClientError('Page unavailable', status);
        return body;
    }

    /**
     * Owner-only diagnostic: is the register reachable with the current route?
     * Never throws and never logs the route itself.
     */
    async probeConnection(): Promise<boolean> {
        try {
            // `attempt: 2` disables the retry ladder — a route check fails fast.
            const { status } = await this.request('/search/companies?q=companies%20house', 2);
            return status < 500;
        } catch {
            return false;
        }
    }

    /** Establish a session once; all features reuse it. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        // Connectivity problems surface as sanitized per-record messages later.
        await this.probeConnection();
        this.warmedUp = true;
    }

    async searchCompanies(query: SearchQuery): Promise<SearchPage> {
        const page = Math.max(1, query.page ?? 1);
        const path = query.useAdvanced
            ? this.buildAdvancedPath(query, page)
            : `/search/companies?q=${encodeURIComponent(query.keyword)}&page=${page}`;

        const { status, body } = await this.request(path);
        if (status === 404) return { companies: [], hasMore: false, totalReported: null };
        if (status >= 400) throw new CompaniesHouseClientError('Unexpected response from the register', status);

        const hasNextPage = /govuk-pagination__next/.test(body);

        if (query.useAdvanced) {
            const { companies, totalReported } = parseAdvancedRows(body);
            return { companies, hasMore: hasNextPage && companies.length > 0, totalReported };
        }

        const companies = parseSearchCards(body);
        return { companies, hasMore: hasNextPage && companies.length > 0, totalReported: null };
    }

    private buildAdvancedPath(query: SearchQuery, page: number): string {
        const params = new URLSearchParams();
        if (query.keyword) params.set('companyNameIncludes', query.keyword);
        if (query.nameExcludes) params.set('companyNameExcludes', query.nameExcludes);
        if (query.location) params.set('registeredOfficeAddress', query.location);
        if (query.status) params.set('status', query.status);
        if (query.companyType) params.set('type', query.companyType);
        if (query.sicCodes?.length) params.set('sicCodes', query.sicCodes.join(','));
        if (page > 1) params.set('page', String(page));

        const applyRange = (from: string | undefined, to: string | undefined, prefix: string) => {
            const start = splitDate(from);
            if (start) {
                params.set(`${prefix}FromDay`, start.day);
                params.set(`${prefix}FromMonth`, start.month);
                params.set(`${prefix}FromYear`, start.year);
            }
            const end = splitDate(to);
            if (end) {
                params.set(`${prefix}ToDay`, end.day);
                params.set(`${prefix}ToMonth`, end.month);
                params.set(`${prefix}ToYear`, end.year);
            }
        };

        applyRange(query.incorporatedFrom, query.incorporatedTo, 'incorporation');
        applyRange(query.dissolvedFrom, query.dissolvedTo, 'dissolved');

        return `/advanced-search/get-results?${params.toString()}`;
    }

    async getCompanyProfile(companyNumber: string): Promise<CompanyProfile> {
        const { status, body } = await this.request(`/company/${encodeURIComponent(companyNumber)}`);
        if (status === 404) throw new CompaniesHouseClientError('Company not found', 404);
        if (status >= 400) throw new CompaniesHouseClientError('Unexpected response from the register', status);
        return parseCompanyProfile(body, companyNumber);
    }

    async getOfficers(
        companyNumber: string,
        options: { page?: number; activeOnly?: boolean } = {},
    ): Promise<{ companyName: string | null; officers: OfficerEntry[]; hasMore: boolean }> {
        const page = Math.max(1, options.page ?? 1);
        const filter = options.activeOnly ? '&filter=active' : '';
        const { status, body } = await this.request(
            `/company/${encodeURIComponent(companyNumber)}/officers?page=${page}${filter}`,
        );
        if (status === 404) return { companyName: null, officers: [], hasMore: false };
        if (status >= 400) throw new CompaniesHouseClientError('Unexpected response from the register', status);
        return {
            companyName: parseCompanyName(body),
            officers: parseOfficers(body),
            hasMore: /govuk-pagination__next/.test(body),
        };
    }

    async getFilingHistory(
        companyNumber: string,
        options: { page?: number } = {},
    ): Promise<{ companyName: string | null; filings: FilingEntry[]; hasMore: boolean }> {
        const page = Math.max(1, options.page ?? 1);
        const { status, body } = await this.request(
            `/company/${encodeURIComponent(companyNumber)}/filing-history?page=${page}`,
        );
        if (status === 404) return { companyName: null, filings: [], hasMore: false };
        if (status >= 400) throw new CompaniesHouseClientError('Unexpected response from the register', status);
        return {
            companyName: parseCompanyName(body),
            filings: parseFilingHistory(body),
            hasMore: /govuk-pagination__next/.test(body),
        };
    }

    async getCharges(companyNumber: string, options: { page?: number } = {}): Promise<ChargesResult> {
        const page = Math.max(1, options.page ?? 1);
        const { status, body } = await this.request(
            `/company/${encodeURIComponent(companyNumber)}/charges?page=${page}`,
        );
        if (status === 404) {
            return {
                companyName: null,
                total: null,
                outstanding: null,
                satisfied: null,
                partSatisfied: null,
                charges: [],
                hasMore: false,
            };
        }
        if (status >= 400) throw new CompaniesHouseClientError('Unexpected response from the register', status);
        return parseCharges(body);
    }

    async getInsolvency(
        companyNumber: string,
    ): Promise<{ companyName: string | null; cases: InsolvencyCase[] }> {
        const { status, body } = await this.request(`/company/${encodeURIComponent(companyNumber)}/insolvency`);
        if (status === 404) return { companyName: null, cases: [] };
        if (status >= 400) throw new CompaniesHouseClientError('Unexpected response from the register', status);
        return { companyName: parseCompanyName(body), cases: parseInsolvency(body) };
    }

    async getOwnership(
        companyNumber: string,
    ): Promise<{ companyName: string | null; owners: OwnershipEntry[] }> {
        const { status, body } = await this.request(
            `/company/${encodeURIComponent(companyNumber)}/persons-with-significant-control`,
        );
        if (status === 404) return { companyName: null, owners: [] };
        if (status >= 400) throw new CompaniesHouseClientError('Unexpected response from the register', status);
        return { companyName: parseCompanyName(body), owners: parseOwnership(body) };
    }
}
