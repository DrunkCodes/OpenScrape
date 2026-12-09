import * as cheerio from 'cheerio';
import type {
    CompanyJobsRecord,
    FeatureType,
    JobDetailsRecord,
    JobSearchRecord,
    UrlScrapeRecord,
} from '../types.js';

export function nowIso(): string {
    return new Date().toISOString();
}

export function s(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function absUrl(href: string | undefined, host: string): string | null {
    if (!href) return null;
    const clean = href.replace(/&amp;/g, '&').trim();
    if (!clean) return null;
    if (clean.startsWith('http')) return clean;
    if (clean.startsWith('/')) return `https://${host}${clean}`;
    return `https://${host}/${clean}`;
}

export function extractJobIdFromUrl(url: string): string | null {
    const m = url.match(/\.id(\d+)/i);
    return m ? m[1] : null;
}

export interface SearchCard {
    jobId: string;
    externalId: string | null;
    title: string | null;
    jobUrl: string | null;
    company: string | null;
    location: string | null;
    salary: string | null;
    jobType: string | null;
    snippet: string | null;
    postedDateText: string | null;
}

function cleanText(value: string): string | null {
    const out = value.replace(/\s+/g, ' ').trim();
    return out || null;
}

/** Parse result cards from a search-results document. */
export function parseSearchCards(html: string, host: string): SearchCard[] {
    const $ = cheerio.load(html);
    const cards: SearchCard[] = [];

    $('efc-job-card').each((_, el) => {
        const $el = $(el);
        const $title = $el.find('a.job-title').first();
        const href = $title.attr('href') ?? '';
        const jobId = extractJobIdFromUrl(href);
        if (!jobId) return;

        const title = cleanText($title.attr('title') ?? '') ?? cleanText($title.find('h3').first().text());
        const jobUrl = absUrl(href, host);

        let company = cleanText($el.find('div.company').first().text());
        if (!company) {
            company = cleanText($el.find('img[itemprop="image"]').first().attr('alt') ?? '');
        }

        const locSpans = $el.find('div.location span').toArray().map((sp) => cleanText($(sp).text()));
        const location = locSpans[0] ?? null;
        const jobType = locSpans.length > 1 ? locSpans[locSpans.length - 1] : null;

        const salary = cleanText($el.find('efc-card-footer span.last-job-criteria').first().text());
        const postedDateText = cleanText($el.find('efc-job-meta span').first().text());

        cards.push({
            jobId,
            externalId: s($el.attr('data-gtm-id')),
            title,
            jobUrl,
            company,
            location,
            salary,
            jobType,
            snippet: null,
            postedDateText,
        });
    });

    return cards;
}

/** Total result count reported on a results document. */
export function parseTotalResults(html: string): number {
    const m = html.match(/Jobs on <span[^>]*>eFinancialCareers<\/span> \(([\d,]+)\)/i)
        ?? html.match(/\(([\d,]+)\)<\/h1>/);
    return m ? Number.parseInt(m[1].replace(/,/g, ''), 10) || 0 : 0;
}

/** True when the document holds search result cards. */
export function hasJobCards(html: string): boolean {
    return html.includes('<efc-job-card');
}

export interface JobDetail {
    jobId: string | null;
    title: string | null;
    company: string | null;
    companyUrl: string | null;
    location: string | null;
    salary: string | null;
    jobType: string | null;
    industry: string | null;
    postedDate: string | null;
    descriptionHtml: string | null;
    descriptionText: string | null;
}

interface LdJobPosting {
    '@type'?: string;
    title?: string;
    description?: string;
    datePosted?: string;
    employmentType?: string | string[];
    hiringOrganization?: { name?: string; sameAs?: string } | string;
    jobLocation?: { address?: Record<string, string> } | Array<{ address?: Record<string, string> }>;
    baseSalary?: string | { value?: unknown; currency?: string; unitText?: string; minValue?: unknown; maxValue?: unknown };
    industry?: string;
    identifier?: { value?: string; name?: string } | string;
}

function pickJobPostingJson(html: string): LdJobPosting | null {
    const $ = cheerio.load(html);
    const blocks: LdJobPosting[] = [];
    $('script[type="application/ld+json"]').each((_, el) => {
        const raw = $(el).html() ?? '';
        if (!raw || !raw.includes('JobPosting')) return;
        try {
            const parsed: unknown = JSON.parse(raw.trim());
            const list = Array.isArray(parsed) ? parsed : [parsed];
            for (const entry of list) {
                const obj = entry as Record<string, unknown>;
                if (obj['@type'] === 'JobPosting') {
                    blocks.push(obj as unknown as LdJobPosting);
                    continue;
                }
                const graph = obj['@graph'];
                if (Array.isArray(graph)) {
                    for (const node of graph) {
                        const n = node as Record<string, unknown>;
                        if (n['@type'] === 'JobPosting') blocks.push(n as unknown as LdJobPosting);
                    }
                }
            }
        } catch {
            /* ignore malformed blocks */
        }
    });
    return blocks[0] ?? null;
}

function stripHtml(html: string): string | null {
    const text = cheerio.load(html).text().replace(/\s+/g, ' ').trim().slice(0, 8000);
    return text || null;
}

const UNIT_LABELS: Record<string, string> = {
    YEAR: 'per year',
    MONTH: 'per month',
    WEEK: 'per week',
    DAY: 'per day',
    HOUR: 'per hour',
};

const COUNTRY_NAMES: Record<string, string> = {
    GB: 'United Kingdom',
    US: 'United States',
    IE: 'Ireland',
    FR: 'France',
    DE: 'Germany',
    CH: 'Switzerland',
    LU: 'Luxembourg',
    NL: 'Netherlands',
    BE: 'Belgium',
    SG: 'Singapore',
    HK: 'Hong Kong',
    AU: 'Australia',
    CA: 'Canada',
    AE: 'United Arab Emirates',
    IN: 'India',
    JP: 'Japan',
    CN: 'China',
    ES: 'Spain',
    IT: 'Italy',
};

const EMPLOYMENT_TYPE_LABELS: Record<string, string> = {
    FULL_TIME: 'Full time',
    PART_TIME: 'Part time',
    CONTRACTOR: 'Contract',
    CONTRACT: 'Contract',
    TEMPORARY: 'Temporary',
    PERMANENT: 'Permanent',
    INTERNSHIP: 'Internship',
    INTERNSHIPS_AND_GRADUATE_TRAINEE: 'Internship',
    GRADUATE: 'Graduate',
    VOLUNTEER: 'Volunteer',
    OTHER: 'Other',
};

export function humanizeEmploymentType(value: string | string[] | undefined): string | null {
    const list = Array.isArray(value) ? value : [value];
    const labels = list
        .map((v) => cleanText(String(v ?? '')))
        .filter((v): v is string => Boolean(v))
        .map((v) => {
            const key = v.toUpperCase().replace(/[\s-]+/g, '_');
            return EMPLOYMENT_TYPE_LABELS[key]
                ?? v.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
        });
    const unique = [...new Set(labels)];
    return unique.length ? unique.join(', ') : null;
}

interface MoneyParts {
    amount: string | null;
    currency: string | null;
    unit: string | null;
}

function collectMoney(value: unknown, parts: MoneyParts): void {
    if (value === null || value === undefined) return;
    if (typeof value === 'number') {
        const formatted = value.toLocaleString('en-US');
        parts.amount = parts.amount ? `${parts.amount} ${formatted}` : formatted;
        return;
    }
    if (typeof value === 'string') {
        const text = cleanText(value);
        if (text) parts.amount = parts.amount ? `${parts.amount} ${text}` : text;
        return;
    }
    if (typeof value === 'object') {
        const obj = value as Record<string, unknown>;
        // Salary bounds and nested amounts can sit at any depth.
        collectMoney(obj.minValue, parts);
        collectMoney(obj.maxValue, parts);
        if (obj.minValue === undefined && obj.maxValue === undefined) {
            collectMoney(obj.value, parts);
        }
        const currency = cleanText(String(obj.currency ?? ''));
        if (currency && !parts.currency) parts.currency = currency;
        const unitRaw = cleanText(String(obj.unitText ?? ''))?.toUpperCase();
        if (unitRaw && !parts.unit) parts.unit = UNIT_LABELS[unitRaw] ?? unitRaw.toLowerCase();
    }
}

function salaryFromLd(value: LdJobPosting['baseSalary']): string | null {
    if (!value) return null;
    if (typeof value === 'string') return cleanText(value);
    const parts: MoneyParts = { amount: null, currency: null, unit: null };
    collectMoney(value, parts);
    if (!parts.amount) return null;
    // Non-numeric amounts ("Competitive", "Unspecified") stand alone.
    if (!/\d/.test(parts.amount)) return parts.amount;
    const suffix = [parts.currency, parts.unit].filter(Boolean).join(' ');
    return cleanText(suffix ? `${parts.amount} ${suffix}` : parts.amount);
}

function locationFromLd(value: LdJobPosting['jobLocation']): string | null {
    const first = Array.isArray(value) ? value[0] : value;
    const addr = first?.address;
    if (!addr) return null;
    const countryRaw = cleanText(String(addr.addressCountry ?? ''));
    const country = countryRaw
        ? (COUNTRY_NAMES[countryRaw.toUpperCase()] ?? countryRaw)
        : null;
    const parts = [
        cleanText(String(addr.addressLocality ?? '')),
        cleanText(String(addr.addressRegion ?? '')),
        country,
    ];
    const out = parts.filter(Boolean).join(', ');
    return out || null;
}

/** Detail titles sometimes carry a trailing location ("Role | London, UK"). */
export function stripLocationSuffix(title: string | null, location: string | null): string | null {
    if (!title) return null;
    const idx = title.lastIndexOf(' | ');
    if (idx <= 0) return title;
    const suffix = title.slice(idx + 3).trim().toLowerCase();
    const city = (location ?? '').split(',')[0].trim().toLowerCase();
    if (suffix && city && (suffix.includes(city) || city.includes(suffix))) {
        return title.slice(0, idx).trim() || title;
    }
    return title;
}

/** Parse the single-job detail view. Returns null when no detail is present. */
export function parseJobDetail(html: string, host: string, pageUrl: string): JobDetail | null {
    const $ = cheerio.load(html);
    const ld = pickJobPostingJson(html);

    const location = locationFromLd(ld?.jobLocation);

    let title = cleanText(String(ld?.title ?? ''));
    if (!title) title = cleanText($('h1').first().text());
    title = stripLocationSuffix(title, location);

    let company = typeof ld?.hiringOrganization === 'string'
        ? cleanText(ld.hiringOrganization)
        : cleanText(ld?.hiringOrganization?.name ?? '');
    let companyUrl = typeof ld?.hiringOrganization === 'object'
        ? (absUrl(ld.hiringOrganization?.sameAs, host) ?? null)
        : null;
    const $co = $('a.companyInfo').first().length
        ? $('a.companyInfo').first()
        : $('a[href*="/companies/"]').first();
    if (!company) company = cleanText($co.text());
    if (!companyUrl) companyUrl = absUrl($co.attr('href'), host);

    let descriptionHtml = cleanText(ld?.description ?? '') ? String(ld?.description) : null;
    let descriptionText = descriptionHtml ? stripHtml(descriptionHtml) : null;
    if (!descriptionText) {
        const $desc = $('[itemprop="description"]').first();
        if ($desc.length) {
            descriptionHtml = $desc.html()?.trim() || null;
            descriptionText = stripHtml($desc.text());
        }
    }
    if (!title || !descriptionText) return null;

    const jobType = humanizeEmploymentType(
        (Array.isArray(ld?.employmentType) ? ld.employmentType : ld?.employmentType) as string | string[] | undefined,
    );

    return {
        jobId: extractJobIdFromUrl(pageUrl)
            ?? cleanText(typeof ld?.identifier === 'string' ? ld.identifier : ld?.identifier?.value ?? ''),
        title,
        company,
        companyUrl,
        location,
        salary: salaryFromLd(ld?.baseSalary),
        jobType,
        industry: cleanText(String(ld?.industry ?? '')),
        postedDate: cleanText(String(ld?.datePosted ?? '')),
        descriptionHtml,
        descriptionText,
    };
}

/* ── Record builders ─────────────────────────────────────── */

function cardToSearchBase(card: SearchCard, url: string) {
    return {
        scrapedAt: nowIso(),
        url,
        job_id: card.jobId,
        job_url: card.jobUrl ?? url,
        title: card.title,
        company: card.company,
        company_url: null as string | null,
        location: card.location,
        salary: card.salary,
        job_type: card.jobType,
        industry: null as string | null,
        snippet: card.snippet,
        posted_date: card.postedDateText,
        apply_url: card.jobUrl ?? url,
    };
}

export function mapSearchCard(
    card: SearchCard,
    url: string,
    searchKeyword: string | null,
    position: number,
): JobSearchRecord {
    return {
        ...cardToSearchBase(card, url),
        featureType: 'job_search',
        description_text: null,
        description_html: null,
        search_keyword: searchKeyword,
        position,
        detailsFetched: false,
    };
}

export function enrichSearchCard(
    base: JobSearchRecord,
    detail: JobDetail,
): JobSearchRecord {
    return {
        ...base,
        // Search cards already carry display-quality titles and locations;
        // details fill the gaps (description, ISO dates) without clobbering them.
        title: base.title ?? detail.title,
        company: detail.company ?? base.company,
        company_url: detail.companyUrl ?? base.company_url,
        location: base.location ?? detail.location,
        salary: detail.salary ?? base.salary,
        job_type: detail.jobType ?? base.job_type,
        industry: detail.industry ?? base.industry,
        snippet: base.snippet ?? detail.descriptionText?.slice(0, 600) ?? null,
        description_text: detail.descriptionText ?? base.description_text,
        description_html: detail.descriptionHtml ?? base.description_html,
        posted_date: detail.postedDate ?? base.posted_date,
        detailsFetched: true,
    };
}

export function mapCompanyCard(
    card: SearchCard,
    url: string,
    companyQuery: string,
    position: number,
): CompanyJobsRecord {
    return {
        ...cardToSearchBase(card, url),
        featureType: 'company_jobs',
        company_query: companyQuery,
        description_text: null,
        description_html: null,
        position,
        detailsFetched: false,
    };
}

export function enrichCompanyCard(
    base: CompanyJobsRecord,
    detail: JobDetail,
): CompanyJobsRecord {
    return {
        ...base,
        title: base.title ?? detail.title,
        company: detail.company ?? base.company,
        company_url: detail.companyUrl ?? base.company_url,
        location: base.location ?? detail.location,
        salary: detail.salary ?? base.salary,
        job_type: detail.jobType ?? base.job_type,
        industry: detail.industry ?? base.industry,
        snippet: base.snippet ?? detail.descriptionText?.slice(0, 600) ?? null,
        description_text: detail.descriptionText ?? base.description_text,
        description_html: detail.descriptionHtml ?? base.description_html,
        posted_date: detail.postedDate ?? base.posted_date,
        detailsFetched: true,
    };
}

export function mapJobDetail(
    detail: JobDetail,
    url: string,
    featureType: 'job_details' = 'job_details',
): JobDetailsRecord {
    return {
        featureType,
        scrapedAt: nowIso(),
        url,
        job_id: detail.jobId,
        job_url: url,
        title: detail.title,
        company: detail.company,
        company_url: detail.companyUrl,
        location: detail.location,
        salary: detail.salary,
        job_type: detail.jobType,
        industry: detail.industry,
        snippet: detail.descriptionText?.slice(0, 600) ?? null,
        description_text: detail.descriptionText,
        description_html: detail.descriptionHtml,
        posted_date: detail.postedDate,
        apply_url: url,
    };
}

export function mapDetailToUrlScrape(
    detail: JobDetail,
    url: string,
    pageType: string,
): UrlScrapeRecord {
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url,
        pageType,
        job_id: detail.jobId,
        title: detail.title,
        company: detail.company,
        location: detail.location,
        salary: detail.salary,
        job_type: detail.jobType,
        description_text: detail.descriptionText,
        data: {},
    };
}

export function mapCardsToUrlScrape(
    cards: SearchCard[],
    url: string,
): UrlScrapeRecord[] {
    return cards.map((card) => ({
        featureType: 'scrape_by_url' as const,
        scrapedAt: nowIso(),
        url,
        pageType: 'search',
        job_id: card.jobId,
        title: card.title,
        company: card.company,
        location: card.location,
        salary: card.salary,
        job_type: card.jobType,
        description_text: card.snippet,
        data: {},
    }));
}

export type { FeatureType };
