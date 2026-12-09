/**
 * Fetch detailed law firm profile information.
 * Standalone feature (explicit URLs) plus the profile parser reused by search.
 */
import * as cheerio from 'cheerio';
import type { FindLawClient } from '../utils/findlawClient.js';
import type { FindFirmRecord, FirmAttorney, NormalizedInput, RunContext } from '../types.js';
import { emptyFirmRecord } from '../types.js';
import type { RunState } from '../utils/runState.js';
import { mapWithConcurrency, LEAD_DETAIL_CONCURRENCY } from '../utils/concurrency.js';
import { isDirectoryOwned } from '../utils/domains.js';

export async function runFirmProfileFeature(
    input: NormalizedInput,
    client: FindLawClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = input.firmUrls;

    if (!urls.length) {
        ctx.log.warning('Firm profiles: no URLs specified — skipping.');
        return;
    }

    ctx.log.info(`Firm profiles: fetching ${urls.length} profile(s), up to ${LEAD_DETAIL_CONCURRENCY} in parallel`);

    await mapWithConcurrency(urls, LEAD_DETAIL_CONCURRENCY, async (url) => {
        if (!state.canContinue()) return;

        try {
            const $ = await client.fetchCheerio(url, { expect: 'FindLaw' });
            const record = parseFirmProfile($, url);

            if (record.name || record.url) {
                const dedupeKey = record.url ?? record.name ?? undefined;
                await ctx.pushData(record, dedupeKey);
                ctx.log.info(`Firm profiles: collected — ${record.name ?? 'unknown'}`);
            } else {
                ctx.log.warning('Firm profiles: a profile could not be read — skipping.');
            }
        } catch {
            ctx.log.error('Firm profiles: a profile could not be fetched — skipping.');
        }
    });
}

export function parseFirmProfile($: cheerio.CheerioAPI, sourceUrl: string): FindFirmRecord {
    const record = emptyFirmRecord('firm_profile', sourceUrl);
    const bodyText = $('body').text();

    // Title / Name from the main heading — "Firm Name - City, State" or just "Firm Name"
    const titleEl = $('h1').first();
    const fullTitle = titleEl.text().trim();
    if (fullTitle) {
        const dashMatch = fullTitle.match(/^(.+?)\s*-\s*(.+)$/);
        if (dashMatch) {
            record.name = dashMatch[1].trim();
            const locParts = dashMatch[2].split(',').map((s: string) => s.trim());
            if (locParts.length >= 2) {
                record.city = locParts[0] || null;
                record.state = locParts[1] || null;
            }
        } else {
            record.name = fullTitle;
        }
    }

    record.url = sourceUrl;

    // Profile image
    const imgEl = $('img.profile-image, img[class*="profile"], img[class*="logo"], div.profile-photo img').first();
    record.profileImage = imgEl.attr('src') || imgEl.attr('data-src') || null;

    // Practice areas
    const practiceAreas: string[] = [];
    const practiceSection = $('h2:contains("Areas of Practice"), h3:contains("Areas of Practice")').first();
    if (practiceSection.length) {
        const list = practiceSection.nextAll('ul, ol').first();
        list.find('li').each((_: number, el: any) => {
            const text = $(el).text().trim();
            if (text && text.length < 100 && !practiceAreas.includes(text)) {
                practiceAreas.push(text);
            }
        });
    }
    if (!practiceAreas.length) {
        $('a[href*="/lawyer/practice/"]').each((_: number, el: any) => {
            const text = $(el).text().trim();
            if (text && text.length < 100 && !practiceAreas.includes(text)) {
                practiceAreas.push(text);
            }
        });
    }
    if (practiceAreas.length) {
        record.practiceAreas = practiceAreas;
        record.mainPracticeArea = practiceAreas[0];
    }

    // Address — contact section, then header paragraphs that look like addresses
    const addressParts: string[] = [];
    $('div[class*="contact"] p, div[class*="address"] p, section[class*="contact"] p').each((_: number, el: any) => {
        const text = $(el).text().trim();
        if (text && /(?:Avenue|Street|Suite|Floor|Road|Boulevard|Drive|Lane|Court|Place|Way)/i.test(text)) {
            addressParts.push(text);
        }
    });
    const headerAddress = $('p')
        .filter((_: number, el: any) => {
            const text = $(el).text();
            return (
                /\d+\s+\w+.*(?:Avenue|Street|Suite|Floor|Road|Boulevard|Drive|Lane|Court|Place|Way)/i.test(text) &&
                /\d{5}/.test(text)
            );
        })
        .first();
    if (headerAddress.length) {
        const addrText = headerAddress.text().trim();
        if (!addressParts.join(' ').includes(addrText)) {
            addressParts.unshift(addrText);
        }
    }
    if (addressParts.length) {
        record.address = addressParts[0];
        if (addressParts.length > 1) record.addressLine2 = addressParts[1];
        const zipMatch = addressParts.join(' ').match(/(\d{5}(?:-\d{4})?)/);
        if (zipMatch) record.zipCode = zipMatch[1];
    }

    // Phone
    const phoneEl = $('a[href^="tel:"]').first();
    const telText = phoneEl.text().replace(/\s+/g, ' ').trim();
    record.phone = telText || null;
    if (!record.phone) {
        const m = bodyText.match(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/);
        if (m) record.phone = m[0].trim();
    }

    // Email
    const emailEl = $('a[href^="mailto:"]').first();
    const mailHref = emailEl.attr('href') || '';
    record.email = mailHref.startsWith('mailto:')
        ? mailHref.replace(/^mailto:/i, '').split('?')[0].trim() || null
        : emailEl.text().includes('@')
          ? emailEl.text().trim()
          : null;

    // Websites + socials. Directory-owned social accounts (footer links) are
    // excluded — only the firm's own profiles are kept.
    const websites: string[] = [];
    const socials: string[] = [];
    $('a[href]').each((_: number, el: any) => {
        const href = $(el).attr('href') || '';
        if (!href.startsWith('http')) return;
        const lower = href.toLowerCase();
        if (
            lower.includes('facebook.com') ||
            lower.includes('twitter.com') ||
            lower.includes('x.com/') ||
            lower.includes('linkedin.com') ||
            lower.includes('instagram.com') ||
            lower.includes('youtube.com')
        ) {
            if (lower.includes('findlaw') || lower.includes('lawyers.com')) return;
            if (!socials.includes(href)) socials.push(href);
            return;
        }
        if (!isDirectoryOwned(href)) {
            const text = $(el).text().trim();
            if (text.includes('Website') || text.includes('Visit') || href.includes('www.')) {
                if (!websites.includes(href)) websites.push(href);
            }
        }
    });
    if (websites.length) {
        record.websites = websites;
        record.website = websites[0];
    }
    if (socials.length) {
        record.socials = socials;
    }

    // Badges
    record.freeConsultation = /free consultation/i.test(bodyText);
    record.superLawyers = /super lawyers/i.test(bodyText);
    const slMatch = bodyText.match(/(\d+)\s*Super Lawyers/);
    if (slMatch) record.superLawyersCount = parseInt(slMatch[1], 10);

    // Years experience
    const expMatch = bodyText.match(/(\d+)\s*Years?\s*Experience/i);
    if (expMatch) record.yearsExperience = parseInt(expMatch[1], 10);

    // Rating and reviews
    const ratingEl = $('span[class*="rating"], div[class*="rating"], span.star-rating').first();
    const ratingText = ratingEl.text().trim();
    const ratingMatch = ratingText.match(/([\d.]+)/);
    if (ratingMatch) record.rating = parseFloat(ratingMatch[1]);

    const reviewEl = $('a[class*="review"], span[class*="review"]').first();
    const reviewText = reviewEl.text().trim();
    const reviewMatch = reviewText.match(/\((\d+)\)/);
    if (reviewMatch) record.reviewCount = parseInt(reviewMatch[1], 10);

    // Description
    const descSection = $('div[class*="description"], div[class*="about"], div[class*="overview"]').first();
    record.description = descSection.text().trim() || null;

    // Attorneys listed by the firm
    const attorneys: FirmAttorney[] = [];
    $('div[class*="attorney"], div[class*="lawyer"]').each((_: number, el: any) => {
        const $el = $(el);
        const nameEl = $el.find('a').first();
        const name = nameEl.text().replace(/\s+/g, ' ').trim();
        const href = nameEl.attr('href');
        const url = href
            ? href.startsWith('http')
              ? href
              : `https://lawyers.findlaw.com${href}`
            : null;
        const titleElA = $el.find('span[class*="title"], p[class*="title"], div[class*="title"]').first();
        const title = titleElA.text().trim() || null;
        const imgElA = $el.find('img').first();
        const profileImage = imgElA.attr('src') || imgElA.attr('data-src') || null;
        const superLawyers = /super lawyers/i.test($el.text());

        if (name && name.length < 120) {
            attorneys.push({ name, url, title, profileImage, superLawyers });
        }
    });
    if (attorneys.length) {
        record.attorneys = attorneys;
        record.attorneyCount = attorneys.length;
    }

    // Additional info
    record.appointments = /virtual appointments/i.test(bodyText)
        ? 'Virtual'
        : /weekday/i.test(bodyText)
          ? 'Weekday'
          : null;
    record.creditCardsAccepted = /credit cards? accepted/i.test(bodyText);
    record.virtualAppointments = /virtual appointments/i.test(bodyText);

    return record;
}
