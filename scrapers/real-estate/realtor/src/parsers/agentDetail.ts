import * as cheerio from 'cheerio';
import type { AgentDetail, SocialMedia } from '../types.js';

export function parseAgentDetail(html: string, url: string): AgentDetail | null {
    const $ = cheerio.load(html);

    const nextDataScript = $('#__NEXT_DATA__').html();
    if (nextDataScript) {
        try {
            const data = JSON.parse(nextDataScript);
            const detail = extractFromNextData(data, url);
            if (detail) return detail;
        } catch { /* ignore */ }
    }

    return parseFromHtml($, url);
}

function extractFromNextData(data: Record<string, unknown>, url: string): AgentDetail | null {
    const paths = [
        ['props', 'pageProps', 'agent'],
        ['props', 'pageProps', 'initialData', 'agent'],
        ['data', 'agent'],
    ];

    for (const path of paths) {
        let current: any = data;
        for (const key of path) {
            if (current && typeof current === 'object' && key in current) {
                current = current[key];
            } else {
                current = null;
                break;
            }
        }
        if (current && typeof current === 'object' && !Array.isArray(current)) {
            return mapAgentDetail(current, url);
        }
    }
    return null;
}

function mapAgentDetail(item: Record<string, unknown>, url: string): AgentDetail {
    const photo: any = item.photo || {};
    const brokerage: any = item.brokerage || item.office || {};
    const contact: any = item.contact_information || item.contact || {};
    const socialMedia: any = item.social_media || {};

    const social: SocialMedia | undefined = socialMedia.facebook || socialMedia.twitter ? {
        facebook: String(socialMedia.facebook || ''),
        twitter: String(socialMedia.twitter || ''),
        linkedin: String(socialMedia.linkedin || ''),
        instagram: String(socialMedia.instagram || ''),
        youtube: String(socialMedia.youtube || ''),
        website: String(socialMedia.website || ''),
    } : undefined;

    return {
        featureType: 'agent_details',
        agentId: String(item.agent_id || item.advertiser_id || item.id || ''),
        name: String(item.full_name || item.name || ''),
        firstName: String(item.first_name || ''),
        lastName: String(item.last_name || ''),
        title: String(item.title || ''),
        photo: String(photo.href || photo.url || ''),
        phone: String(item.phone || contact.phone || ''),
        url,
        brokerage: String(item.office_name || brokerage.name || ''),
        rating: typeof item.review_score === 'number' ? item.review_score : undefined,
        reviewCount: typeof item.review_count === 'number' ? item.review_count : undefined,
        email: String(item.email || contact.email || ''),
        website: String(item.website || item.personal_url || ''),
        licenseNumber: String(item.license_number || item.license || ''),
        languages: Array.isArray(item.languages) ? item.languages.map(String) : undefined,
        specializations: Array.isArray(item.specializations) ? item.specializations.map(String) : undefined,
        experience: typeof item.years_of_experience === 'number' ? item.years_of_experience : undefined,
        transactionCount: typeof item.transaction_count === 'number' ? item.transaction_count : undefined,
        serviceAreas: Array.isArray(item.service_areas) ? item.service_areas.map(String) : undefined,
        about: String(item.about_me || item.bio || ''),
        socialMedia: social,
        scrapedAt: new Date().toISOString(),
    };
}

function parseFromHtml($: cheerio.CheerioAPI, url: string): AgentDetail {
    const name = $('h1, [data-testid="agent-name"], [class*="agent-name"]').first().text().trim();
    const phone = $('a[href^="tel:"]').first().text().trim() || $('[data-testid="agent-phone"]').first().text().trim();
    const email = $('a[href^="mailto:"]').first().attr('href')?.replace('mailto:', '') || '';
    const img = $('img[class*="agent"], [data-testid="agent-photo"] img').first().attr('src') || '';
    const brokerage = $('[class*="brokerage"], [class*="office"], [data-testid="agent-office"]').first().text().trim();
    const about = $('[class*="about"], [data-testid="agent-bio"]').first().text().trim();

    const socialMedia: SocialMedia = {};
    $('a[href*="facebook.com"]').each((_: any, el: any) => { socialMedia.facebook = $(el).attr('href'); });
    $('a[href*="twitter.com"], a[href*="x.com"]').each((_: any, el: any) => { socialMedia.twitter = $(el).attr('href'); });
    $('a[href*="linkedin.com"]').each((_: any, el: any) => { socialMedia.linkedin = $(el).attr('href'); });
    $('a[href*="instagram.com"]').each((_: any, el: any) => { socialMedia.instagram = $(el).attr('href'); });

    return {
        featureType: 'agent_details',
        agentId: url.match(/(\d+)$/)?.[1] || '',
        name: name || 'Unknown Agent',
        photo: img || undefined,
        phone: phone || undefined,
        url,
        brokerage: brokerage || undefined,
        email: email || undefined,
        about: about || undefined,
        socialMedia: Object.keys(socialMedia).length > 0 ? socialMedia : undefined,
        scrapedAt: new Date().toISOString(),
    };
}