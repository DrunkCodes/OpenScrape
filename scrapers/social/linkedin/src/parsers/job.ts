import * as cheerio from 'cheerio';
import type { JobRecord } from '../types.js';
import { cleanText, nowISO, toInt } from '../utils/fields.js';
import { extractJsonLd, findByType } from '../utils/jsonld.js';

export interface JobCard {
    jobId: string;
    title: string | null;
    company: string | null;
    companyUrl: string | null;
    companyLogo: string | null;
    location: string | null;
    listedAtISO: string | null;
    postedTimeAgo: string | null;
    jobUrl: string;
}

/** Parse the HTML fragment returned by seeMoreJobPostings/search into job cards. */
export function parseJobSearchCards(html: string): JobCard[] {
    const $ = cheerio.load(html);
    const cards: JobCard[] = [];

    $('li').each((_, li) => {
        const $li = $(li);
        const base = $li.find('[data-entity-urn]').first();
        const urn = base.attr('data-entity-urn') || '';
        const idMatch = /urn:li:jobPosting:(\d+)/.exec(urn);
        if (!idMatch) return;
        const jobId = idMatch[1];

        const title = cleanText($li.find('.base-search-card__title').first().text());
        const companyAnchor = $li.find('.base-search-card__subtitle a').first();
        const company = cleanText(companyAnchor.text());
        const companyUrl = companyAnchor.attr('href')?.split('?')[0] ?? null;
        const location = cleanText($li.find('.job-search-card__location').first().text());
        const time = $li.find('time').first();
        const listedAt = time.attr('datetime');
        const listedAtISO = listedAt ? new Date(listedAt).toISOString() : null;
        const postedTimeAgo = cleanText(time.text());
        const logo = $li.find('img').first();
        const companyLogo = logo.attr('data-delayed-url') || logo.attr('src') || null;
        const link = $li.find('a.base-card__full-link').first().attr('href')
            || `https://www.linkedin.com/jobs/view/${jobId}/`;

        cards.push({
            jobId,
            title,
            company,
            companyUrl,
            companyLogo,
            location,
            listedAtISO,
            postedTimeAgo,
            jobUrl: link.split('?')[0],
        });
    });

    return cards;
}

/** Parse the job detail HTML fragment from jobPosting/{id}. */
export function parseJobDetail(
    html: string,
    card: JobCard,
    options: { includeRaw?: boolean; searchQuery?: string | null; position?: number | null } = {},
): JobRecord {
    const $ = cheerio.load(html);

    const descEl = $('.show-more-less-html__markup').first();
    const descriptionHtml = descEl.length ? descEl.html() : null;
    const descriptionText = cleanText(descEl.text());

    const criteria: Record<string, string> = {};
    $('.description__job-criteria-item').each((_, el) => {
        const key = cleanText($(el).find('.description__job-criteria-subheader').text());
        const val = cleanText($(el).find('.description__job-criteria-text').text());
        if (key && val) criteria[key.toLowerCase()] = val;
    });

    const applicantText = cleanText($('.num-applicants__caption, .topcard__flavor--metadata').text());
    const applicantCount = applicantText ? toInt(applicantText) : null;
    const easyApply = /easy apply/i.test(html) || null;

    const applyUrl = $('a[data-tracking-control-name*="apply"]').first().attr('href')
        || $('.apply-button').first().attr('href')
        || null;

    // JSON-LD JobPosting enriches salary / dates when present.
    const ld = findByType(extractJsonLd($), 'JobPosting');
    const salary = extractSalary(ld);
    const workplaceType = card.location && /remote|hybrid|on-?site/i.test(card.location)
        ? (/(remote|hybrid|on-?site)/i.exec(card.location)?.[1] ?? null)
        : null;

    return {
        featureType: 'job',
        jobId: card.jobId,
        title: card.title,
        company: card.company,
        companyUrl: card.companyUrl,
        companyLogo: card.companyLogo,
        location: card.location,
        workplaceType,
        listedAtISO: card.listedAtISO,
        postedTimeAgo: card.postedTimeAgo,
        applyUrl: applyUrl ? applyUrl.split('?')[0] : null,
        jobUrl: card.jobUrl,
        salary,
        descriptionText,
        descriptionHtml,
        seniorityLevel: criteria['seniority level'] ?? null,
        employmentType: criteria['employment type'] ?? null,
        jobFunction: criteria['job function'] ?? null,
        industries: criteria['industries'] ?? null,
        applicantCount,
        easyApply,
        searchQuery: options.searchQuery ?? null,
        position: options.position ?? null,
        scrapedAt: nowISO(),
        raw: options.includeRaw ? { criteria, jsonLd: ld ?? undefined } : undefined,
    };
}

function extractSalary(ld: Record<string, unknown> | null): string | null {
    if (!ld) return null;
    const bs = ld['baseSalary'] as Record<string, unknown> | undefined;
    if (!bs) return null;
    const value = bs['value'] as Record<string, unknown> | undefined;
    const currency = bs['currency'] ?? '';
    if (value) {
        const min = value['minValue'];
        const max = value['maxValue'];
        const unit = value['unitText'];
        if (min || max) return cleanText(`${currency} ${min ?? ''}${max ? `-${max}` : ''} ${unit ?? ''}`);
    }
    return null;
}

/** Build a JobRecord from a search card only (when detail fetching is disabled). */
export function jobFromCard(
    card: JobCard,
    options: { searchQuery?: string | null; position?: number | null } = {},
): JobRecord {
    return {
        featureType: 'job',
        jobId: card.jobId,
        title: card.title,
        company: card.company,
        companyUrl: card.companyUrl,
        companyLogo: card.companyLogo,
        location: card.location,
        workplaceType: null,
        listedAtISO: card.listedAtISO,
        postedTimeAgo: card.postedTimeAgo,
        applyUrl: null,
        jobUrl: card.jobUrl,
        salary: null,
        descriptionText: null,
        descriptionHtml: null,
        seniorityLevel: null,
        employmentType: null,
        jobFunction: null,
        industries: null,
        applicantCount: null,
        easyApply: null,
        searchQuery: options.searchQuery ?? null,
        position: options.position ?? null,
        scrapedAt: nowISO(),
    };
}
