import * as cheerio from 'cheerio';
import type {
    CompanyJobsRecord,
    FeatureType,
    JobDetailsRecord,
    JobSearchRecord,
    UrlScrapeRecord,
} from '../types.js';

const BASE = 'https://www.jobserve.com';

export function nowIso(): string {
    return new Date().toISOString();
}

export function s(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function absUrl(href: string | undefined, market: string): string | null {
    if (!href) return null;
    const clean = href.replace(/&amp;/g, '&');
    if (clean.startsWith('http')) return clean;
    if (clean.startsWith('/')) return `${BASE}${clean}`;
    return `${BASE}/${market}/${clean}`;
}

export function extractJobIdFromUrl(url: string): string | null {
    const m = url.match(/[?&](?:jobid|jid)=([A-F0-9]{10,})/i) ?? url.match(/-([A-F0-9]{17})(?:\/|$)/);
    return m ? m[1].toUpperCase() : null;
}

export function extractShidFromUrl(url: string): string | null {
    const m = url.match(/[?&]shid=([A-F0-9]+)/i);
    return m ? m[1].toUpperCase() : null;
}

export interface SearchCard {
    jobId: string;
    title: string | null;
    jobUrl: string | null;
    location: string | null;
    salary: string | null;
    jobType: string | null;
    industry: string | null;
    company: string | null;
    companyUrl: string | null;
    snippet: string | null;
    postedDate: string | null;
    startDate: string | null;
    duration: string | null;
    reference: string | null;
    applyUrl: string | null;
}

/** Parse result cards from a results-page document. */
export function parseSearchCards(html: string, market: string): SearchCard[] {
    const $ = cheerio.load(html);
    const cards: SearchCard[] = [];

    $('div.jobListItem[id]').each((_, el) => {
        const $el = $(el);
        const jobId = ($el.attr('id') ?? '').trim().toUpperCase();
        if (!jobId) return;

        const $title = $el.find('a.jobListPosition').first();
        const title = $title.text().trim() || null;
        const jobUrl = absUrl($title.attr('href'), market);

        const locEl = $el.find('#summlocation').first();
        const location = locEl.attr('title')?.trim() || locEl.text().trim() || null;
        const rateEl = $el.find('#summrate').first();
        const salary = rateEl.attr('title')?.trim() || rateEl.text().trim() || null;
        const typeEl = $el.find('#summtype').first();
        const jobType = typeEl.attr('title')?.trim() || typeEl.text().trim() || null;

        const industry = $el.find('.jobListDetailsPanel a[href*="sector-jobs"]').first().text().trim() || null;

        let company: string | null = null;
        let companyUrl: string | null = null;
        $el.find('.jobListDetailsPanel .jobListDetail a').each((__, a) => {
            if (company) return;
            const href = $(a).attr('href') ?? '';
            if (href.includes('DirectoryUrl') || href.includes('/Listings/')) {
                company = $(a).text().trim() || null;
                companyUrl = absUrl(href, market);
            }
        });

        const $skills = $el.find('p.jobListSkills').first().clone();
        $skills.find('a').remove();
        const snippet = $skills.text().replace(/\s+/g, ' ').trim().slice(0, 600) || null;

        const postedEl = $el.find('#summposteddate').first();
        const postedDate = postedEl.attr('title')?.trim() || postedEl.text().trim() || null;
        const startEl = $el.find('#summstartdate').first();
        const startDate = startEl.attr('title')?.trim() || startEl.text().trim() || null;
        const durEl = $el.find('#summduration').first();
        const duration = durEl.attr('title')?.trim() || durEl.text().trim() || null;
        const refEl = $el.find('#summreference').first();
        const reference = refEl.attr('title')?.trim() || refEl.text().trim() || null;

        const applyUrl = absUrl($el.find('a.jobListApply').first().attr('href'), market);

        cards.push({
            jobId,
            title,
            jobUrl,
            location,
            salary,
            jobType,
            industry,
            company,
            companyUrl,
            snippet,
            postedDate,
            startDate,
            duration,
            reference,
            applyUrl,
        });
    });

    return cards;
}

export interface JobDetail {
    jobId: string | null;
    title: string | null;
    locationSalary: string | null;
    location: string | null;
    salary: string | null;
    jobType: string | null;
    company: string | null;
    postedDate: string | null;
    descriptionHtml: string | null;
    descriptionText: string | null;
    applyUrl: string | null;
    agencyLogoUrl: string | null;
}

/** Parse the single-job detail view. Returns null when no detail is present. */
export function parseJobDetail(html: string, market: string, pageUrl: string): JobDetail | null {
    const $ = cheerio.load(html);
    const $panel = $('#JobDetailPanel');
    if (!$panel.length) return null;

    const title = $('#td_jobpositionnolink').first().text().trim()
        || $('h1.positiontitle').first().text().trim()
        || $('meta[property="og:title"]').attr('content')?.trim()
        || null;
    if (!title) return null;

    const locationSalary = $('#td_location_salary').first().text().trim() || null;
    const jobType = $('#td_job_type').first().text().trim() || null;
    const postedBy = $('#td_posted_by').first().text().replace(/^\s*Posted by:\s*/i, '').trim() || null;
    const postedDate = $('#td_posted_date').first().text().replace(/^\s*Posted:\s*/i, '').trim() || null;

    const $skills = $('#md_skills').first();
    const descriptionHtml = $skills.length ? ($skills.html()?.trim() || null) : null;
    const descriptionText = $skills.length
        ? $skills.text().replace(/\s+/g, ' ').trim().slice(0, 8000) || null
        : null;

    let location: string | null = null;
    let salary: string | null = null;
    if (locationSalary) {
        const parts = locationSalary.split(' - ');
        if (parts.length >= 2) {
            location = parts[0].trim() || null;
            salary = parts.slice(1).join(' - ').trim() || null;
        } else {
            location = locationSalary;
        }
    }

    const applyUrl = absUrl($('#td_applynewwin_btn').first().attr('href'), market)
        ?? absUrl($('#apply_btn a').first().attr('href'), market);
    const agencyLogoUrl = $('#md_agency_logo').first().attr('src') || null;
    const jobId = $('#jidval').first().attr('value')?.toUpperCase()
        ?? extractJobIdFromUrl(pageUrl);

    return {
        jobId,
        title,
        locationSalary,
        location,
        salary,
        jobType,
        company: postedBy,
        postedDate,
        descriptionHtml,
        descriptionText,
        applyUrl,
        agencyLogoUrl,
    };
}

/** Total result count reported on a results page. */
export function parseTotalJobs(html: string): number {
    const m = html.match(/name="ctl00\$main\$totalJobs"[^>]*value="([^"]*)"/);
    return m ? Number.parseInt(m[1], 10) || 0 : 0;
}

/* ── Record builders ─────────────────────────────────────── */

function cardToSearchBase(card: SearchCard, _market: string, url: string) {
    return {
        scrapedAt: nowIso(),
        url,
        job_id: card.jobId,
        job_url: card.jobUrl ?? url,
        title: card.title,
        company: card.company,
        company_url: card.companyUrl,
        location: card.location,
        salary: card.salary,
        job_type: card.jobType,
        industry: card.industry,
        snippet: card.snippet,
        posted_date: card.postedDate,
        start_date: card.startDate,
        duration: card.duration,
        reference: card.reference,
        apply_url: card.applyUrl,
    };
}

export function mapSearchCard(
    card: SearchCard,
    _market: string,
    url: string,
    searchKeyword: string | null,
    position: number,
): JobSearchRecord {
    return {
        ...cardToSearchBase(card, _market, url),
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
        title: detail.title ?? base.title,
        company: detail.company ?? base.company,
        location: detail.location ?? base.location,
        salary: detail.salary ?? base.salary,
        job_type: detail.jobType ?? base.job_type,
        description_text: detail.descriptionText ?? base.description_text,
        description_html: detail.descriptionHtml ?? base.description_html,
        posted_date: detail.postedDate ?? base.posted_date,
        apply_url: detail.applyUrl ?? base.apply_url,
        detailsFetched: true,
    };
}

export function mapCompanyCard(
    card: SearchCard,
    _market: string,
    url: string,
    companyQuery: string,
    position: number,
): CompanyJobsRecord {
    return {
        ...cardToSearchBase(card, _market, url),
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
        title: detail.title ?? base.title,
        company: detail.company ?? base.company,
        location: detail.location ?? base.location,
        salary: detail.salary ?? base.salary,
        job_type: detail.jobType ?? base.job_type,
        description_text: detail.descriptionText ?? base.description_text,
        description_html: detail.descriptionHtml ?? base.description_html,
        posted_date: detail.postedDate ?? base.posted_date,
        apply_url: detail.applyUrl ?? base.apply_url,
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
        company_url: null,
        location: detail.location ?? detail.locationSalary,
        salary: detail.salary,
        job_type: detail.jobType,
        industry: null,
        snippet: detail.descriptionText?.slice(0, 600) ?? null,
        description_text: detail.descriptionText,
        description_html: detail.descriptionHtml,
        posted_date: detail.postedDate,
        start_date: null,
        duration: null,
        reference: null,
        permalink: null,
        apply_url: detail.applyUrl,
        agency_logo_url: detail.agencyLogoUrl,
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
        location: detail.location ?? detail.locationSalary,
        salary: detail.salary,
        job_type: detail.jobType,
        description_text: detail.descriptionText,
        data: {},
    };
}

export function mapCardsToUrlScrape(
    cards: SearchCard[],
    url: string,
    _market: string,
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
