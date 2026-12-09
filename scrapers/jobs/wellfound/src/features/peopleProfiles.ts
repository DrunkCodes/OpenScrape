/**
 * People profiles feature.
 *
 * Collects startup people profiles from /u/ profile URLs. These pages expose
 * a limited public view (name, headline, avatar) plus any public social links
 * the member chose to display. Lead details (social links) are added when
 * available — profiles without them are still exported.
 */

import * as cheerio from 'cheerio';
import type { NormalizedInput, PersonRecord, RunContext } from '../types.js';
import { emptyPersonRecord } from '../types.js';
import type { RunState } from '../utils/runState.js';
import type { WellfoundClient } from '../utils/wellfoundClient.js';
import { extractEmailsFromHtml, extractSocialLinks, isWellfoundPersonUrl } from '../utils/leadEnrichment.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';

/** Parse a public profile page into a person row (pure function). */
export function parsePersonProfile(html: string, profileUrl: string): PersonRecord | null {
    const $ = cheerio.load(html);
    const name = $('h1').first().text().trim();
    if (!name) return null;

    const person = emptyPersonRecord();
    person.name = name;
    person.title = $('h2').first().text().trim() || null;
    person.profileUrl = profileUrl;

    // Avatar: first photo-like image on the page.
    $('img').each((_, el) => {
        const src = $(el).attr('src') || '';
        if (!person.avatarUrl && /photo|avatar|user/i.test(src)) {
            person.avatarUrl = src;
        }
    });

    // Public social links displayed on the profile.
    const pageText = $.text() + ' ' + $.html();
    const socials = extractSocialLinks(pageText, 'wellfound.com');
    person.linkedinUrl = socials.linkedin;
    person.twitterUrl = socials.twitter;
    person.githubUrl = socials.github;

    // Public contact email if the member exposed one (mailto links only).
    const emails = extractEmailsFromHtml($.html());
    person.email = emails[0] ?? null;

    return person;
}

/** Run the people-profiles feature for the provided URLs. */
export async function runPeopleProfiles(
    input: NormalizedInput,
    client: WellfoundClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = input.peopleUrls.filter((u) => isWellfoundPersonUrl(u));
    const skipped = input.peopleUrls.length - urls.length;
    if (skipped > 0) {
        ctx.log.warning(
            `${skipped} profile URL(s) were skipped — only public member profile URLs are supported.`,
        );
    }
    if (!urls.length) return;

    ctx.log.info(`Collecting ${urls.length} profile(s)…`);

    for (let i = 0; i < urls.length; i++) {
        if (!state.canContinue()) break;
        const url = urls[i];
        if (state.isDuplicate(`person:${url}`)) continue;
        try {
            const html = await client.fetchHtml(url, { warmup: i === 0 });
            const person = parsePersonProfile(html, url);
            if (person) {
                const ok = await ctx.pushData(person, `person:${url}`);
                if (!ok) break;
                ctx.log.info(`Collected profile ${i + 1}/${urls.length}`);
            } else {
                ctx.log.warning(`Profile ${i + 1}/${urls.length} could not be read — skipped.`);
            }
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            ctx.log.error(`Profile ${i + 1} could not be collected: ${safeErrorMessage(error)}`);
        }
    }
}
