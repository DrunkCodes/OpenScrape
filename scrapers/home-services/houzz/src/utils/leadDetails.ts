/**
 * Lead details — the opt-in enrichment phase.
 *
 * When "Enable lead details" is on, each professional is enriched with the
 * contact information their own public presence carries: the contact details
 * on their profile record when the listing row lacked them, plus public
 * addresses listed on their own website.
 *
 * Every professional is exported whether or not extra details are found —
 * nothing is filtered on completeness, so the output is complete and the run
 * length stays predictable.
 */
import { mapWithConcurrency } from './concurrency.js';
import { extractEmails, mergeProfessionalDetails, parseProfessionalPage } from './parsers.js';
import type { HouzzClient } from './client.js';
import type { ProfessionalRecord } from '../types.js';

/** Same-domain pages most likely to carry contact details. */
const HIGH_VALUE_LINK = /(contact|about|team|quote|estimate|support|reach)/i;
const MEDIUM_VALUE_LINK = /(company|services|staff|location|faq|careers|who-we-are)/i;

/** Candidate same-domain pages from a page's own links, best first. */
export function extractContactLinks(html: string, website: string): string[] {
    let base: URL;
    try {
        base = new URL(website);
    } catch {
        return [];
    }

    const scored = new Map<string, number>();
    for (const match of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
        const href = (match[1] ?? '').trim();
        if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) continue;
        if (href.startsWith('javascript:')) continue;

        let url: URL;
        try {
            url = new URL(href, base);
        } catch {
            continue;
        }
        // Same site only — never wander off to unrelated destinations.
        if (url.hostname !== base.hostname) continue;
        if (url.pathname === '/' || url.pathname === base.pathname) continue;

        const linkText = match[2] ?? '';
        const score =
            HIGH_VALUE_LINK.test(url.pathname) || HIGH_VALUE_LINK.test(linkText)
                ? 3
                : MEDIUM_VALUE_LINK.test(url.pathname) || MEDIUM_VALUE_LINK.test(linkText)
                  ? 1
                  : 0;
        if (score === 0) continue;

        url.hash = '';
        url.search = '';
        const key = url.toString().replace(/\/$/, '');
        if ((scored.get(key) ?? 0) < score) scored.set(key, score);
    }

    return [...scored.entries()].sort((a, b) => b[1] - a[1]).map(([url]) => url);
}

/**
 * Contact addresses on a professional's own site.
 * Fast path: the homepage alone often carries them in its footer.
 */
export async function crawlSiteForEmails(
    fetchPage: (url: string) => Promise<string | null>,
    website: string,
    maxPages: number,
    concurrency: number,
): Promise<string[]> {
    const home = await fetchPage(website);
    if (!home) return [];

    const homeEmails = extractEmails(home);
    if (homeEmails.length > 0) return homeEmails;

    const candidates = extractContactLinks(home, website).slice(0, Math.max(1, maxPages));
    if (!candidates.length) return [];

    const pages = await mapWithConcurrency(candidates, Math.max(1, concurrency), async (url) => {
        try {
            return await fetchPage(url);
        } catch {
            return null;
        }
    });

    const emails = new Set<string>(homeEmails);
    for (const page of pages) {
        if (!page) continue;
        for (const email of extractEmails(page)) emails.add(email);
    }
    return [...emails];
}

export interface LeadDetailsOptions {
    /** Max extra pages to check on a professional's own site. */
    maxSitePages: number;
    /** Parallel site lookups used inside one enrichment. */
    concurrency: number;
}

/**
 * Collect the extra lead details for one professional row, in place.
 * Failures are swallowed — a row is never dropped because enrichment failed.
 */
export async function enrichProfessional(
    record: ProfessionalRecord,
    client: HouzzClient,
    options: LeadDetailsOptions,
): Promise<ProfessionalRecord> {
    // A listing row is often thinner than the professional's own record — fill
    // in the gaps before chasing their website.
    if (record.profileUrl && (!record.website || !record.phone)) {
        try {
            const profileHtml = await client.fetchPage(record.profileUrl);
            mergeProfessionalDetails(record, parseProfessionalPage(profileHtml, record.profileUrl));
        } catch {
            /* keep the listing row as-is */
        }
    }

    if (record.website) {
        try {
            const found = await crawlSiteForEmails(
                (url) => client.fetchExternalPage(url),
                record.website,
                options.maxSitePages,
                options.concurrency,
            );
            if (found.length) {
                const merged = new Set<string>(record.emails);
                for (const email of found) merged.add(email);
                record.emails = [...merged];
                record.email = record.emails[0] ?? null;
            }
        } catch {
            /* website unreachable — no extra details */
        }
    }

    record.leadDetailsComplete = true;
    return record;
}
