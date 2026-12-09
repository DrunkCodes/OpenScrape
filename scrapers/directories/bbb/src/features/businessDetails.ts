import type { BusinessRecord, NormalizedInput, RunContext } from '../types.js';
import type { BbbBrowser } from '../utils/bbbBrowser.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { attachWebsiteEmails, fetchMappedProfiles } from '../utils/enrich.js';

/** URLs per round — keeps profile reads parallel and output streaming. */
const DETAIL_BATCH = 25;

/** Normalize a directory profile identifier (numeric ID or full URL) to a URL. */
function toProfileUrl(value: string): string {
    const v = value.trim();
    if (/^https?:\/\//i.test(v)) return v;
    return `https://www.bbb.org${v.startsWith('/') ? '' : '/'}${v}`;
}

export async function runBusinessDetails(
    input: NormalizedInput,
    browser: BbbBrowser,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.profileUrls.map(toProfileUrl).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }
    ctx.log.info(LogMessages.detailsStart(urls.length));

    let stop = false;
    for (let round = 0; round < urls.length && !stop; round += DETAIL_BATCH) {
        if (!(await state.canContinue(maxItems))) break;

        // Reserve slots for this round, then read all profiles in parallel.
        const claimed: string[] = [];
        for (const url of urls.slice(round, round + DETAIL_BATCH)) {
            const slot = await ctx.claim(`detail:${url}`);
            if (slot === 'stop') {
                stop = true;
                break;
            }
            if (slot === 'skip') continue;
            claimed.push(url);
        }
        if (!claimed.length) continue;

        const profiles = await fetchMappedProfiles(browser, claimed);
        const rows: BusinessRecord[] = [];
        for (const url of claimed) {
            const record = profiles.get(url);
            if (!record) {
                ctx.log.warning(LogMessages.detailsMissing(url));
                continue;
            }
            if (!record.url) record.url = url;
            rows.push(record);
        }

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

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
