import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';
import type { JobRecord } from '../types.js';
import { cleanText, nowISO } from '../utils/fields.js';
import { extractHtidocid, normalizeShareLink } from '../utils/url.js';
import { extractNextPageToken, parseJobsFromAfData } from './afData.js';

export interface ParseSearchOptions {
    searchQuery: string | null;
    searchLocation: string | null;
    searchTaskIndex: number | null;
    searchTaskLabel: string | null;
    page: number;
    includeRaw?: boolean;
    domain?: string;
}

function parseExtensions($: cheerio.CheerioAPI, root: cheerio.Cheerio<AnyNode>): string[] {
    const extensions: string[] = [];
    root.find('span[aria-label]').each((_, el) => {
        const label = cleanText($(el).attr('aria-label'));
        if (label) extensions.push(label);
    });
    return [...new Set(extensions)];
}

function cardToJob(
    $: cheerio.CheerioAPI,
    card: cheerio.Cheerio<AnyNode>,
    context: ParseSearchOptions,
    position: number,
): JobRecord | null {
    const title = cleanText(
        card.find('.tNxQIb.PUpOsf, .BjJfJf.PUpOsf, div.tNxQIb').first().text()
            || card.find('[role="heading"]').first().text(),
    );
    const company = cleanText(
        card.find('.wHYlTd.MKCbgd.a3jPc, .vNEEBe, .a3jPc').first().text(),
    );
    const location = cleanText(
        card.find('.wHYlTd.FqK3wc.MKCbgd, .Qk80Jf').first().text(),
    );
    const via = cleanText(
        card.find('.wHYlTd.FqK3wc.MKCbgd, .Qk80Jf').eq(1).text()
            || card.find('.PUpOsf + div').first().text(),
    );

    const shareAttr = card.attr('data-share-url')
        || card.closest('[data-share-url]').attr('data-share-url')
        || card.find('[data-share-url]').first().attr('data-share-url')
        || card.find('a[href*="htidocid"]').first().attr('href')
        || card.find('.MQUd2b').first().attr('href');
    const shareLink = normalizeShareLink(shareAttr ?? null, context.domain);
    const htidocid = extractHtidocid(shareLink) ?? extractHtidocid(shareAttr ?? null);

    if (!title && !company && !shareLink) return null;

    const extensions = parseExtensions($, card);
    const postedAtLabel = cleanText(
        card.find('span[aria-label$="ago"]').first().attr('aria-label')
            || card.find('span.LL4CDc').first().text(),
    );
    const salary = cleanText(card.find('span[aria-label^="Salary"]').first().attr('aria-label'));
    const scheduleType = cleanText(card.find('span[aria-label^="Employment"]').first().attr('aria-label'));

    return {
        featureType: 'job',
        sourceMode: 'aggregator',
        jobId: htidocid,
        htidocid,
        title,
        company,
        location,
        via,
        postedAt: null,
        postedAtLabel,
        scheduleType,
        salary,
        workplaceType: extensions.find((e) => /remote|hybrid|on.?site/i.test(e)) ?? null,
        extensions,
        description: null,
        descriptionHtml: null,
        jobHighlights: [],
        applyOptions: [],
        applyLink: null,
        thumbnail: null,
        shareLink,
        jobUrl: null,
        searchQuery: context.searchQuery,
        searchLocation: context.searchLocation,
        searchTaskIndex: context.searchTaskIndex,
        searchTaskLabel: context.searchTaskLabel,
        position,
        page: context.page,
        scrapedAt: nowISO(),
    };
}

function parseHtmlCards(html: string, context: ParseSearchOptions): JobRecord[] {
    const $ = cheerio.load(html);
    const selectors = ['[data-share-url]', '.EimVGf[data-share-url]', '.EimVGf', 'div.nJXhWc li', 'li.iFjolb', 'div.PwjeAc', 'div.ogntYb'];
    const jobs: JobRecord[] = [];
    const seen = new Set<string>();

    for (const selector of selectors) {
        $(selector).each((_, el) => {
            const card = $(el);
            const record = cardToJob($, card, context, jobs.length + 1);
            if (!record) return;
            const key = record.htidocid ?? record.jobId ?? `${record.title}|${record.company}|${record.location}`;
            if (seen.has(key)) return;
            seen.add(key);
            jobs.push(record);
        });
        if (jobs.length) break;
    }

    return jobs;
}

export function parseSearchPage(html: string, context: ParseSearchOptions): { jobs: JobRecord[]; nextPageToken: string | null } {
    const fromAf = parseJobsFromAfData(html, { ...context, position: 0 });
    const fromHtml = parseHtmlCards(html, context);

    const merged: JobRecord[] = [];
    const seen = new Set<string>();
    for (const job of [...fromHtml, ...fromAf]) {
        const key = job.htidocid ?? job.jobId ?? `${job.title}|${job.company}|${job.location}`;
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push({ ...job, position: merged.length + 1, page: context.page });
    }

    return {
        jobs: merged,
        nextPageToken: extractNextPageToken(html),
    };
}

export function isBlockedResponse(html: string, statusCode: number): 'searchguard' | 'rate_limit' | 'ok' {
    if (statusCode === 429) return 'rate_limit';
    if (/SG_REL|enablejs|sg_trbl/i.test(html)) return 'searchguard';
    if (/unusual traffic|sorry\/index/i.test(html)) return 'rate_limit';
    if (html.length < 50_000 && !/EimVGf|BjJfJf|AF_initDataCallback|nJXhWc|htlcard/i.test(html)) {
        return 'searchguard';
    }
    return 'ok';
}