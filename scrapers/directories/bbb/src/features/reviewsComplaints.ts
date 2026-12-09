import type { BusinessRecord, NormalizedInput, RunContext } from '../types.js';
import type { BbbBrowser } from '../utils/bbbBrowser.js';
import { mapLatestReviews, mapProfile } from '../utils/mapping.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { attachWebsiteEmails } from '../utils/enrich.js';

/** URLs per round — keeps profile reads parallel and output streaming. */
const REVIEWS_BATCH = 25;

function toProfileUrl(value: string): string {
    const v = value.trim();
    if (/^https?:\/\//i.test(v)) return v;
    return `https://www.bbb.org${v.startsWith('/') ? '' : '/'}${v}`;
}

export async function runReviewsComplaints(
    input: NormalizedInput,
    browser: BbbBrowser,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.profileUrls.map(toProfileUrl).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.reviewsSkip);
        return;
    }
    ctx.log.info(LogMessages.reviewsStart(urls.length));

    let stop = false;
    for (let round = 0; round < urls.length && !stop; round += REVIEWS_BATCH) {
        if (!(await state.canContinue(maxItems))) break;

        const claimed: string[] = [];
        for (const url of urls.slice(round, round + REVIEWS_BATCH)) {
            const slot = await ctx.claim(`reviews:${url}`);
            if (slot === 'stop') {
                stop = true;
                break;
            }
            if (slot === 'skip') continue;
            claimed.push(url);
        }
        if (!claimed.length) continue;

        const profiles = await browser.fetchProfiles(claimed);
        const rows: BusinessRecord[] = [];
        for (const url of claimed) {
            const profile = profiles.get(url);
            if (!profile) {
                ctx.log.warning(LogMessages.detailsMissing(url));
                continue;
            }
            const record = mapProfile(profile);
            record.featureType = 'reviews_complaints';
            if (!record.url) record.url = url;
            record.latestReviews = mapLatestReviews(profile, input.reviewsMaxItems);
            rows.push(record);
        }

        // Reputation rows already carry profile emails; website discovery adds
        // the rest when the business publishes them.
        const emailCount = await attachWebsiteEmails(rows, input.discoverWebsiteEmails, browser, ctx);
        if (emailCount) ctx.log.info(LogMessages.emailsDiscovered(emailCount));

        for (const record of rows) {
            const ok = await ctx.write(record);
            if (!ok) {
                stop = true;
                break;
            }
        }
    }

    ctx.log.info(LogMessages.reviewsDone(await state.getTotalPushed()));
}
