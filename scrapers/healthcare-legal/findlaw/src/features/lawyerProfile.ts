/**
 * Fetch detailed attorney profile information.
 * Standalone feature (explicit URLs) plus the profile parser reused by search.
 */
import * as cheerio from 'cheerio';
import type { FindLawClient } from '../utils/findlawClient.js';
import type { FindLawyerRecord, NormalizedInput, RunContext } from '../types.js';
import { emptyLawyerRecord } from '../types.js';
import type { RunState } from '../utils/runState.js';
import { mapWithConcurrency, LEAD_DETAIL_CONCURRENCY } from '../utils/concurrency.js';
import { cleanAwardList, isDirectoryOwned } from '../utils/domains.js';

export async function runLawyerProfileFeature(
    input: NormalizedInput,
    client: FindLawClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = input.lawyerUrls;

    if (!urls.length) {
        ctx.log.warning('Lawyer profiles: no URLs specified — skipping.');
        return;
    }

    ctx.log.info(`Lawyer profiles: fetching ${urls.length} profile(s), up to ${LEAD_DETAIL_CONCURRENCY} in parallel`);

    await mapWithConcurrency(urls, LEAD_DETAIL_CONCURRENCY, async (url) => {
        if (!state.canContinue()) return;

        try {
            const $ = await client.fetchCheerio(url, { expect: 'FindLaw' });
            const record = parseLawyerProfile($, url);

            if (record.name || record.url) {
                const dedupeKey = record.url ?? record.name ?? undefined;
                await ctx.pushData(record, dedupeKey);
                ctx.log.info(`Lawyer profiles: collected — ${record.name ?? 'unknown'}`);
            } else {
                ctx.log.warning('Lawyer profiles: a profile could not be read — skipping.');
            }
        } catch {
            ctx.log.error('Lawyer profiles: a profile could not be fetched — skipping.');
        }
    });
}

export function parseLawyerProfile($: cheerio.CheerioAPI, sourceUrl: string): FindLawyerRecord {
    const record = emptyLawyerRecord('lawyer_profile', sourceUrl);
    const bodyText = $('body').text();

    // Title / Name from the main heading — "Name - City, State" or just "Name"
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
    const imgEl = $('img.profile-image, img[class*="profile"], img[class*="avatar"], div.profile-photo img').first();
    record.profileImage = imgEl.attr('src') || imgEl.attr('data-src') || null;

    // Firm name and URL
    const firmLink = $('a[href*="/lawyer/firm/"]').first();
    record.firmName = firmLink.text().trim() || null;
    const firmHref = firmLink.attr('href');
    record.firmUrl = firmHref
        ? firmHref.startsWith('http')
          ? firmHref
          : `https://lawyers.findlaw.com${firmHref}`
        : null;

    // Practice areas — only from the Areas of Practice section or practice links.
    const practiceAreas: string[] = [];
    const practiceSection = $(
        'h2:contains("Areas of Practice"), h3:contains("Areas of Practice"), h2:contains("Practice Areas"), h3:contains("Practice Areas")',
    ).first();
    if (practiceSection.length) {
        const list = practiceSection.nextAll('ul, ol').first();
        list.find('li').each((_: number, el: any) => {
            const text = $(el).text().trim();
            if (text && text.length > 2 && text.length < 80 && !text.includes('\n') && !practiceAreas.includes(text)) {
                practiceAreas.push(text);
            }
        });
        practiceSection
            .parent()
            .find('a[href*="/lawyer/practice/"], a[href*="/practice/"]')
            .each((_: number, el: any) => {
                const text = $(el).text().trim();
                if (text && text.length > 2 && text.length < 80 && !practiceAreas.includes(text)) {
                    practiceAreas.push(text);
                }
            });
    }
    if (!practiceAreas.length) {
        $('a[href*="/lawyer/practice/"]').each((_: number, el: any) => {
            const text = $(el).text().trim();
            if (text && text.length > 2 && text.length < 80 && !practiceAreas.includes(text)) {
                practiceAreas.push(text);
            }
        });
    }
    if (practiceAreas.length) {
        record.practiceAreas = practiceAreas;
        record.mainPracticeArea = practiceAreas[0];
    }

    // Address
    const addressEl = $('div[class*="address"], span[class*="address"], p:contains("Avenue"), p:contains("Street"), p:contains("Suite"), p:contains("Floor")').first();
    const addressText = addressEl.text().trim();
    if (addressText) {
        record.address = addressText;
        const zipMatch = addressText.match(/(\d{5}(?:-\d{4})?)/);
        if (zipMatch) record.zipCode = zipMatch[1];
    }

    // Phone — prefer tel: href digits over "Call Now"
    const phoneEl = $('a[href^="tel:"], a.directory_phone, a.phone-button').first();
    const telHref = phoneEl.attr('href') || '';
    if (telHref.startsWith('tel:')) {
        const digits = telHref.replace(/^tel:/i, '').replace(/\D/g, '');
        const d = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
        if (d.length === 10) {
            record.phone = `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
        } else {
            record.phone = telHref.replace(/^tel:/i, '').trim() || null;
        }
    }
    if (!record.phone || /call now/i.test(record.phone)) {
        const m = bodyText.match(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/);
        if (m) record.phone = m[0].trim();
    }

    // Email
    const emailEl = $('a[href^="mailto:"]').first();
    const mailHref = emailEl.attr('href') || '';
    if (mailHref.startsWith('mailto:')) {
        record.email = mailHref.replace(/^mailto:/i, '').split('?')[0].trim() || null;
    } else {
        const et = emailEl.text().trim();
        if (et.includes('@')) record.email = et;
    }

    // Websites + socials. Directory-owned social accounts (footer links) are
    // excluded — only the attorney's own profiles are kept.
    const websites: string[] = [];
    const socials: string[] = [];
    $('a[href]').each((_: number, el: any) => {
        const href = $(el).attr('href') || '';
        if (!href.startsWith('http')) return;
        const lower = href.toLowerCase();
        if (lower.includes('facebook.com') || lower.includes('fb.com') ||
            lower.includes('twitter.com') || lower.includes('x.com/') ||
            lower.includes('linkedin.com') || lower.includes('instagram.com') ||
            lower.includes('youtube.com') || lower.includes('youtu.be')) {
            if (lower.includes('findlaw') || lower.includes('lawyers.com')) return;
            if (!socials.includes(href)) socials.push(href);
            return;
        }
        if (!isDirectoryOwned(href)) {
            const text = $(el).text().trim();
            if (
                /website|visit|official/i.test(text) ||
                lower.includes('www.') ||
                (text.length < 40 && !text.includes('@'))
            ) {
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
    record.avPreeminent = /AV.*Preeminent/i.test(bodyText);
    record.leadCounsel = /Lead Counsel/i.test(bodyText);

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

    // Bio / Overview
    const overviewSection = $('div[class*="overview"], div[class*="bio"], div[class*="description"]').first();
    record.overview = overviewSection.text().trim() || null;

    // Awards and Honors
    const awards: string[] = [];
    const honors: string[] = [];
    $('li').each((_: number, el: any) => {
        const text = $(el).text().trim();
        const parent = $(el).closest('div[class*="award"], div[class*="honor"], section');
        if (parent.length && text && text.length < 200) {
            if (/award/i.test(parent.text().substring(0, 50))) {
                awards.push(text);
            } else if (/honor/i.test(parent.text().substring(0, 50))) {
                honors.push(text);
            }
        }
    });
    // Award legends describe the award rather than name one this attorney won.
    const cleanAwards = cleanAwardList(awards);
    const cleanHonors = cleanAwardList(honors);
    if (cleanAwards) record.awards = cleanAwards;
    if (cleanHonors) record.honors = cleanHonors;

    // Languages
    const langMatch = bodyText.match(/Languages?:\s*(.+?)(?:\n|$)/i);
    if (langMatch) {
        record.languages = langMatch[1].split(',').map((s: string) => s.trim()).filter(Boolean);
    }

    return record;
}
