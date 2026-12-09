import { load, type CheerioAPI } from 'cheerio';
import { buildMarketplaceUrl, getMarketplace } from '../config/countries.js';
import type { AmazonCountryCode } from '../types.js';
import { extractEmailsFromHtml } from '../utils/email.js';
import { cleanText, parseCount } from '../utils/parsing.js';
import { isSellerNotFound } from '../utils/html.js';

export function buildSellerProfileUrl(sellerId: string, country: AmazonCountryCode): string {
    const { marketplaceId } = getMarketplace(country);
    const params = new URLSearchParams({ seller: sellerId.toUpperCase(), marketplaceID: marketplaceId });
    return buildMarketplaceUrl(`/sp?${params.toString()}`, country);
}

export interface SellerProfileData {
    sellerName: string | null;
    businessName: string | null;
    businessAddress: string | null;
    phone: string | null;
    emails: string[];
    website: string | null;
    positiveFeedbackPercent: number | null;
    feedbackCount30d: number | null;
    feedbackCount90d: number | null;
    feedbackCount12m: number | null;
    ratingsCount: number | null;
}

/** Convert HTML to label-separated lines so section text doesn't run together. */
function htmlToLines(html: string): string[] {
    const withBreaks = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(div|p|span|li|tr|td|th|h\d|dt|dd)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ');
    const text: string = load(withBreaks).text();
    return text
        .split(/\r?\n/)
        .map((line: string) => line.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
}

/**
 * Take the value that follows a label line, collecting continuation lines
 * until the next known label (multi-line business addresses etc.).
 */
function sectionAfterLabel(
    lines: string[],
    labelPattern: RegExp,
    stopPattern: RegExp,
): string | null {
    const idx = lines.findIndex((line) => labelPattern.test(line));
    if (idx === -1) return null;
    const first = lines[idx].replace(labelPattern, '').replace(/^[:\s]+/, '').trim();
    const collected = first ? [first] : [];
    for (let i = idx + 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        if (stopPattern.test(line)) break;
        collected.push(line);
        if (collected.join(' ').length > 220) break;
    }
    let text = collected.join(' ').trim();
    // Trim trailing boilerplate sections glued into the same line.
    text = text
        .replace(/\s*(?:Shipping|Return|Feedback|Privacy|Terms|About)\s+Policies?[\s\S]*$/i, '')
        .replace(/\s*Unless noted otherwise[\s\S]*$/i, '')
        .trim();
    return text || null;
}

const PROFILE_STOP_LABELS = /^(Business Name|Business Address|Company Name|Registered Address|Seller Name|Phone(?:\s*Number)?|Telephone|Email|Contact|Feedback|Positive|Shipping|Return|Privacy|Terms|Policies|About|Warranty|History|Customer)/i;

function extractProfileFields(lines: string[]): {
    businessName: string | null;
    businessAddress: string | null;
    phone: string | null;
} {
    return {
        businessName: sectionAfterLabel(lines, /^(Business Name|Company Name)\b[:\s]*/i, PROFILE_STOP_LABELS),
        businessAddress: sectionAfterLabel(lines, /^(Business Address|Registered Address|Registered Office)\b[:\s]*/i, PROFILE_STOP_LABELS),
        phone: sectionAfterLabel(lines, /^(Phone(?:\s*Number)?|Telephone(?:\s*Number)?)\b[:\s]*/i, PROFILE_STOP_LABELS),
    };
}

/** Social domains to exclude when scanning for the seller's own website. */
const SOCIAL_DOMAINS = [
    'facebook.', 'instagram.', 'twitter.', 'x.com', 'youtube.', 'tiktok.', 'linkedin.',
    'pinterest.', 'wa.me', 'whatsapp.', 't.me', 'amazon.', 'amzn.', 'a.co', 'google.',
    'apple.com', 'reddit.com', 'discord.', 'snapchat.',
];

/** Marketplace-owned / template sites that appear in seller-page footers — never the seller's website. */
const MARKETPLACE_FAMILY_DOMAINS = [
    'shopbop.com', 'zappos.com', 'woot.com', 'audible.com', 'primevideo.com',
    'wholefoodsmarket.com', 'abebooks.com', 'bookdepository.com', 'dpreview.com',
    'imdb.com', 'twitch.tv', 'comixology.com', 'aws.amazon', 'alexa.com', 'ring.com',
    'blinkforhome.com', 'eero.com', 'pillpack.com', 'zoox.com', 'mgm.com', 'souq.com',
];

/** Find the text content of the element following a label like "Business Address:". */
function labeledValue($: CheerioAPI, labelPattern: RegExp): string | null {
    let found: string | null = null;
    $('div,span,p,td,th,dt,dd,b,strong,h2,h3,h4').each((_i, el) => {
        if (found) return false;
        const text = $(el).text().replace(/\s+/g, ' ').trim();
        if (!text || text.length > 120 || !labelPattern.test(text)) return;
        // Prefer explicit value containers: label element with a value sibling.
        const nextSibling = $(el).next();
        if (nextSibling.length) {
            const siblingText = nextSibling.text().replace(/\s+/g, ' ').trim();
            if (siblingText && siblingText !== text) {
                found = siblingText;
                return false;
            }
        }
        // Label and value inside the same element: strip the label itself.
        const remainder = text.replace(labelPattern, '').replace(/^[:\s]+/, '').trim();
        // Reject remainders that are just another label or punctuation.
        if (remainder && !/^(business|company|registered|seller|phone|telephone|address|name|email)/i.test(remainder)) {
            found = remainder;
        } else if (remainder && !/[:：]\s*$/.test(text)) {
            found = remainder;
        }
        return false;
    });
    return cleanText(found);
}

function findExternalWebsite($: CheerioAPI): string | null {
    const candidates: string[] = [];
    $('a[href^="http"]').each((_i, el) => {
        const href = $(el).attr('href');
        if (!href) return;
        let parsed: URL;
        try {
            parsed = new URL(href);
        } catch {
            return;
        }
        const host = parsed.hostname.toLowerCase();
        if (SOCIAL_DOMAINS.some((d) => host.includes(d))) return;
        if (MARKETPLACE_FAMILY_DOMAINS.some((d) => host.includes(d))) return;
        const text = ($(el).text() ?? '').toLowerCase();
        const looksLikeWebsite = /website|visit|store|shop|web\s*site|homepage/.test(text) || !text;
        if (looksLikeWebsite) candidates.push(href.split('?')[0]);
    });
    return candidates[0] ?? null;
}

function parseFeedbackTable(html: string): Pick<SellerProfileData, 'positiveFeedbackPercent' | 'feedbackCount30d' | 'feedbackCount90d' | 'feedbackCount12m' | 'ratingsCount'> {
    const result = {
        positiveFeedbackPercent: null as number | null,
        feedbackCount30d: null as number | null,
        feedbackCount90d: null as number | null,
        feedbackCount12m: null as number | null,
        ratingsCount: null as number | null,
    };

    // "98% positive in the last 30 days" style summary.
    const percentMatch = html.match(/(\d{1,3})\s*% positive/i) ?? html.match(/(\d{1,3})%?\s*positive/i);
    if (percentMatch) {
        const value = parseInt(percentMatch[1], 10);
        if (value >= 0 && value <= 100) result.positiveFeedbackPercent = value;
    }

    result.ratingsCount = parseCount(
        html.match(/([\d,]+)\s+(?:total\s+)?(?:feedback\s+)?ratings/i)?.[1] ?? null,
    );

    // Feedback table rows: 30 / 90 / 180 / 365 days with count + percent cells.
    const rowPattern = /(\d[\d,]*)\s*<\/td>\s*<td[^>]*>\s*(?:<span[^>]*>)?(\d+)%/gi;
    const rows: Array<{ count: number; percent: number }> = [];
    for (const match of html.matchAll(rowPattern)) {
        const count = parseInt(match[1].replace(/,/g, ''), 10);
        const percent = parseInt(match[2], 10);
        if (Number.isFinite(count) && Number.isFinite(percent)) rows.push({ count, percent });
    }
    if (rows.length >= 1) result.feedbackCount30d = rows[0].count;
    if (rows.length >= 2) result.feedbackCount90d = rows[1].count;
    if (rows.length >= 4) result.feedbackCount12m = rows[3].count;
    if (rows.length >= 1 && result.positiveFeedbackPercent === null) {
        result.positiveFeedbackPercent = rows[0].percent;
    }
    return result;
}

export function parseSellerProfile(html: string, $: CheerioAPI, _sellerId: string): SellerProfileData {
    const nameCandidates = [
        $('#sellerName').first().text().trim(),
        $('.spp-cnt-seller-name').first().text().trim(),
        $('#myStoreHeader .storeHeaderName').first().text().trim(),
        $('h1').first().text().trim(),
    ];
    const sellerName = cleanText(nameCandidates.find((n) => n && n.length <= 120) ?? null);

    const emails = extractEmailsFromHtml(html).filter((e) => !e.includes('amazon'));
    const website = findExternalWebsite($);

    // Primary extraction: line-based parse of the profile labels.
    const lines = htmlToLines(html);
    const fields = extractProfileFields(lines);

    // Fallbacks for older label/value DOM layouts.
    const businessName =
        fields.businessName ?? labeledValue($, /business\s*name/i) ?? labeledValue($, /company\s*name/i) ?? sellerName;
    const businessAddress =
        fields.businessAddress ??
        labeledValue($, /business\s*address/i) ??
        labeledValue($, /registered\s*(?:office\s*)?address/i) ??
        labeledValue($, /seller\s*address/i);
    const phone =
        fields.phone ??
        labeledValue($, /(?:phone|telephone)\s*number/i) ??
        cleanText(html.match(/(?:phone|telephone)[:\s#<>/a-z="'-]{0,40}([+\d][\d\s\-().]{7,25})/i)?.[1] ?? null);

    return {
        sellerName,
        businessName: cleanText(businessName),
        businessAddress,
        phone,
        emails,
        website,
        ...parseFeedbackTable(html),
    };
}

export function isSellerPageMissing(html: string): boolean {
    return isSellerNotFound(html);
}
