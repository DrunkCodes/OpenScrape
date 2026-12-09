import * as cheerio from 'cheerio';
import type { ApplyOption, JobHighlight, JobRecord } from '../types.js';
import { cleanText } from '../utils/fields.js';

export function enrichJobFromDetailHtml(base: JobRecord, html: string, includeRaw = false): JobRecord {
    const $ = cheerio.load(html);

    const descriptionEl = $('.HBvzbc, .YgLbBe, .show-more-less-html__markup, div[jsname="Y9ZOLb"]').first();
    const descriptionHtml = descriptionEl.length ? descriptionEl.html() : null;
    const descriptionText = cleanText(descriptionEl.text());

    const highlights: JobHighlight[] = [];
    $('div[jsname="UwbBuc"] div, .HBRO0d div, .job-highlights div').each((_, section) => {
        const $section = $(section);
        const title = cleanText($section.find('h2, h3, .l3gL0e, .BN3Bjd').first().text());
        const items: string[] = [];
        $section.find('li').each((__, li) => {
            const item = cleanText($(li).text());
            if (item) items.push(item);
        });
        if (title && items.length) highlights.push({ title, items });
    });

    const applyOptions: ApplyOption[] = [];
    const applySelectors = [
        'a[href*="google_jobs_apply"]',
        'a[data-tracking-control-name*="apply"]',
        'a[href*="utm_campaign=google_jobs_apply"]',
        '.apply-button a',
        'a[aria-label*="Apply"]',
        'div[role="link"][href]',
    ];
    for (const selector of applySelectors) {
        $(selector).each((_, a) => {
            const link = $(a).attr('href') ?? null;
            const title = cleanText($(a).text()) || cleanText($(a).attr('aria-label'));
            if (!link || link.startsWith('#')) return;
            const normalized = link.startsWith('/url?')
                ? decodeURIComponent(/[?&]q=([^&]+)/.exec(link)?.[1] ?? link)
                : link;
            if (!applyOptions.some((opt) => opt.link === normalized)) {
                applyOptions.push({ title: title || 'Apply', link: normalized.split('#')[0] });
            }
        });
        if (applyOptions.length) break;
    }

    const extensions = [...base.extensions];
    $('span[aria-label]').each((_, el) => {
        const label = cleanText($(el).attr('aria-label'));
        if (label && !extensions.includes(label)) extensions.push(label);
    });

    return {
        ...base,
        title: base.title ?? cleanText($('h2.HMzLle, h1, .tNxQIb').first().text()),
        company: base.company ?? cleanText($('.vNEEBe, .wHYlTd.a3jPc').first().text()),
        location: base.location ?? cleanText($('.Qk80Jf').first().text()),
        description: descriptionText ?? base.description,
        descriptionHtml: descriptionHtml ?? base.descriptionHtml,
        jobHighlights: highlights.length ? highlights : base.jobHighlights,
        applyOptions: applyOptions.length ? applyOptions : base.applyOptions,
        applyLink: applyOptions.find((opt) => !opt.link?.includes('google.com/search'))?.link
            ?? applyOptions[0]?.link
            ?? base.applyLink,
        extensions,
        raw: includeRaw ? { detailHtmlLength: html.length } : base.raw,
    };
}