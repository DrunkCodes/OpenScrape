import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';
import type { JobRecord } from '../types.js';
import { cleanText, nowISO } from '../utils/fields.js';

const CAREERS_BASE = 'https://www.google.com/about/careers/applications';

export interface ParseCareersOptions {
    searchQuery: string | null;
    searchLocation: string | null;
    searchTaskIndex: number | null;
    searchTaskLabel: string | null;
    page: number;
    includeRaw?: boolean;
}

function parseTitleFromAria(ariaLabel: string | undefined): string | null {
    if (!ariaLabel) return null;
    const match = /^Learn more about (.+)$/i.exec(ariaLabel.trim());
    return cleanText(match?.[1] ?? ariaLabel);
}

function extractJobId(href: string | undefined): string | null {
    if (!href) return null;
    const match = /jobs\/results\/(\d+)-/i.exec(href);
    return match?.[1] ?? null;
}

function cardLocation($: cheerio.CheerioAPI, card: cheerio.Cheerio<AnyNode>): string | null {
    const loc = cleanText(card.find('.UNGouf, [class*="location"], span[jsname="i4Trr"]').first().text());
    if (loc) return loc;
    const lines = card.find('span, div').toArray()
        .map((el) => cleanText($(el).text()))
        .filter((t) => t && /,/.test(t) && t.length < 120);
    return lines[0] ?? null;
}

export function parseCareersSearchHtml(html: string, context: ParseCareersOptions): JobRecord[] {
    const $ = cheerio.load(html);
    const jobs: JobRecord[] = [];
    const seen = new Set<string>();

    $('a[jsname="hSRGPd"], a[href*="jobs/results/"]').each((_, el) => {
        const link = $(el);
        const href = link.attr('href') ?? '';
        if (!href.includes('jobs/results/')) return;

        const jobId = extractJobId(href);
        const title = parseTitleFromAria(link.attr('aria-label')) ?? cleanText(link.attr('aria-label'));
        if (!title && !jobId) return;

        const key = jobId ?? title ?? '';
        if (!key || seen.has(key)) return;
        seen.add(key);

        const card = link.closest('li, div[jscontroller], div.VfPpkd-rymPhb');
        const location = cardLocation($, card) ?? context.searchLocation;
        const absoluteUrl = href.startsWith('http')
            ? href
            : `${CAREERS_BASE}/${href.replace(/^\//, '')}`;

        jobs.push({
            featureType: 'job',
            sourceMode: 'careers',
            jobId,
            htidocid: null,
            title,
            company: 'Google',
            location,
            via: 'Google Careers',
            postedAt: null,
            postedAtLabel: null,
            scheduleType: null,
            salary: null,
            workplaceType: null,
            extensions: [],
            description: cleanText(card.find('ul li').slice(0, 3).text()) || null,
            descriptionHtml: null,
            jobHighlights: [],
            applyOptions: [{ title: 'Google Careers', link: absoluteUrl }],
            applyLink: absoluteUrl,
            thumbnail: null,
            shareLink: absoluteUrl,
            jobUrl: absoluteUrl,
            searchQuery: context.searchQuery,
            searchLocation: context.searchLocation,
            searchTaskIndex: context.searchTaskIndex,
            searchTaskLabel: context.searchTaskLabel,
            position: jobs.length + 1,
            page: context.page,
            scrapedAt: nowISO(),
            raw: context.includeRaw ? { href, ariaLabel: link.attr('aria-label') } : undefined,
        });
    });

    return jobs;
}