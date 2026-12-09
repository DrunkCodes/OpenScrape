/**
 * Listing-agent contact extraction for one property listing.
 *
 * Faithful port of the proven production parser in the LeadzKit project. The
 * page's embedded state is JSON with backslash-escaped quotes
 * (`\"key\":\"value\"`), so the escaped form is tried first and the plain form
 * is the fallback — for every field, across the whole page.
 */

import { emptyLeadDetails, type LeadDetails } from '../types.js';
import { extractEmailsFromHtml } from './websiteContact.js';

/** Reads `\"key\":\"value\"` (escaped JSON) first, then plain `"key":"value"`. */
function extractEscaped(html: string, key: string): string | null {
    if (!html) return null;
    // Escaped variant: key\":\"value\"
    const escaped = new RegExp(`${key}\\\\":\\\\"([^\\\\"]+)\\\\"`);
    const m = html.match(escaped);
    if (m?.[1]) return decodeEntities(m[1]);
    // Plain variant: "key":"value"
    const plain = new RegExp(`"${key}"\\s*:\\s*"([^"]+)"`);
    const m2 = html.match(plain);
    return m2?.[1] ? decodeEntities(m2[1]) : null;
}

function decodeEntities(s: string): string {
    return s
        .replace(/\\u0026/g, '&')
        .replace(/\\u0027/g, "'")
        .replace(/\\u002F/g, '/')
        .replace(/\\\//g, '/')
        .replace(/&amp;/g, '&')
        .trim();
}

function firstMatch(html: string, re: RegExp): string | null {
    const m = html.match(re);
    return m?.[1] ? decodeEntities(m[1]) : null;
}

const BLOCKED_SOCIAL_HANDLES = ['redfin', 'redfinrealestate'];

function pickSocial(html: string, re: RegExp, blocked: string[]): string | null {
    const m = html.match(re);
    if (!m) return null;
    const handle = (m[1] ?? '').toLowerCase();
    if (blocked.some((b) => handle === b || handle.startsWith(b))) return null;
    return m[0].startsWith('http') ? m[0] : `https://${m[0]}`;
}

/** Keeps only values that look like a dialable number. */
function normalizePhone(raw: string | null): string | null {
    if (!raw) return null;
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 11) return null;
    return raw.trim();
}

/** Extracts the listing agent's contact details from a listing page. */
export function parseListingAgent(html: string): LeadDetails {
    const lead = emptyLeadDetails();
    if (!html || html.length < 1_000) return lead;

    lead.agentName =
        extractEscaped(html, 'agentName') ?? firstMatch(html, /"agentName"\s*:\s*"([^"]+)"/);
    lead.brokerName =
        extractEscaped(html, 'brokerName') ?? firstMatch(html, /"brokerName"\s*:\s*"([^"]+)"/);

    // The agent's direct line first, then brokerage office lines.
    lead.agentPhone = normalizePhone(
        extractEscaped(html, 'listingAgentNumber') ??
            extractEscaped(html, 'agentPhoneNumber') ??
            extractEscaped(html, 'agentBusinessPhone'),
    );

    lead.officePhone = normalizePhone(
        extractEscaped(html, 'phoneNumber') ??
            extractEscaped(html, 'brokerPhoneNumber') ??
            extractEscaped(html, 'officePhoneNumber') ??
            firstMatch(html, /href="tel:([^"]+)"/),
    );

    // Listings rarely publish the agent's email directly; the first usable one
    // on the page belongs to the listing agent or their brokerage.
    lead.agentEmail =
        extractEscaped(html, 'emailAddress') ??
        extractEscaped(html, 'agentEmail') ??
        extractEmailsFromHtml(html).find((email) => !email.includes('redfin.com')) ??
        null;

    // Public agent profile link — prefer profile paths over generic socials.
    const agentSlug =
        firstMatch(html, /\\\/real-estate-agents\\\/([A-Za-z0-9._%-]+)/) ??
        firstMatch(html, /\/real-estate-agents\/([A-Za-z0-9._%-]+)/);
    lead.agentUrl = agentSlug
        ? agentSlug.startsWith('http')
            ? agentSlug
            : `https://www.redfin.com/real-estate-agents/${agentSlug.replace(/^real-estate-agents\//, '')}`
        : null;

    lead.agentWebsite = extractEscaped(html, 'websiteUrl') ?? extractEscaped(html, 'agentWebsite');

    // Social profiles — generic brand pages are filtered out.
    lead.facebook = pickSocial(html, /facebook\.com\/([A-Za-z0-9._%-]+)/i, BLOCKED_SOCIAL_HANDLES);
    lead.linkedin = pickSocial(html, /linkedin\.com\/(?:in|company)\/([A-Za-z0-9._%-]+)/i, ['redfin']);
    lead.instagram = pickSocial(html, /instagram\.com\/([A-Za-z0-9._%-]+)/i, BLOCKED_SOCIAL_HANDLES);
    lead.twitter = pickSocial(html, /(?:twitter|x)\.com\/([A-Za-z0-9._%-]+)/i, ['redfin']);

    return lead;
}
