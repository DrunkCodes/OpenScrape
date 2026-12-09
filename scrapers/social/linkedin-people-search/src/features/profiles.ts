import type { NormalizedInput, ProfileRecord, RunContext } from '../types.js';
import type { LinkedInClient } from '../utils/linkedinClient.js';
import type { SerpClient } from '../utils/serp.js';
import { parseProfileHandle } from '../utils/fields.js';
import { mergeProfileRecords, parsePublicProfile, parseVoyagerProfile } from '../parsers/profile.js';
import { applyProfileEnrichment } from '../utils/enrich.js';
import { LogMessages } from '../utils/actorLog.js';
import { runPeopleSearch } from './search.js';

export async function fetchProfile(
    handle: string,
    client: LinkedInClient,
    ctx: RunContext,
    options: { includeRaw: boolean; searchQuery?: string | null },
): Promise<ProfileRecord | null> {
    const profileUrl = `https://www.linkedin.com/in/${encodeURIComponent(handle)}`;
    let record: ProfileRecord | null = null;

    try {
        const html = await client.fetchPublicHtml(profileUrl);
        record = parsePublicProfile(html, profileUrl, options);
        if (!record) ctx.log.warning(LogMessages.profileLimited(handle));
    } catch {
        ctx.log.warning(LogMessages.profileFailed(handle));
    }

    if (client.isAuthenticated) {
        try {
            const data = await client.voyagerRequest<Record<string, unknown>>(
                `/identity/profiles/${encodeURIComponent(handle)}/profileView`,
            );
            const voyager = parseVoyagerProfile(data, profileUrl, options);
            record = record ? mergeProfileRecords(record, voyager) : voyager;
            ctx.log.info(LogMessages.profileExtended(handle));
        } catch {
            if (!record) ctx.log.warning(LogMessages.profileFailed(handle));
        }
    }

    return record;
}

export async function runProfiles(
    input: NormalizedInput,
    client: LinkedInClient,
    serp: SerpClient,
    ctx: RunContext,
): Promise<void> {
    if (input.searchMode === 'keyword') {
        await runPeopleSearch(input, client, serp, ctx);
        return;
    }

    const handles = input.profileUrls.map(parseProfileHandle).filter(Boolean) as string[];
    if (!handles.length) {
        ctx.log.warning('No valid profile URLs or handles provided');
        return;
    }

    let pushed = 0;
    for (const handle of handles) {
        if (pushed >= input.maxItems) break;
        ctx.log.info(`Profile: ${handle}`);
        const record = await fetchProfile(handle, client, ctx, { includeRaw: input.includeRaw });
        if (record) {
            await applyProfileEnrichment(record, input, client, ctx);
            await ctx.pushData(record);
            pushed += 1;
        }
    }
    ctx.log.info(`Done: ${pushed} profile(s) collected`);
}