import type { NormalizedInput, ProfileRecord, RunContext } from '../types.js';
import type { LinkedInClient } from '../utils/linkedinClient.js';
import type { SerpClient } from '../utils/serp.js';
import { parseProfileHandle } from '../utils/fields.js';
import { parsePublicProfile, parseVoyagerProfile } from '../parsers/profile.js';
import { applyProfileEnrichment } from '../utils/enrich.js';
import { LogMessages } from '../utils/actorLog.js';
import { runEntitySearch } from './search.js';

export async function fetchProfile(
    handle: string,
    client: LinkedInClient,
    ctx: RunContext,
    options: { includeRaw: boolean; searchQuery?: string | null },
): Promise<ProfileRecord | null> {
    const profileUrl = `https://www.linkedin.com/in/${encodeURIComponent(handle)}`;

    try {
        const html = await client.fetchPublicHtml(profileUrl);
        const record = parsePublicProfile(html, profileUrl, options);
        if (record) return record;
        ctx.log.warning(LogMessages.profileLimited(handle));
    } catch {
        ctx.log.warning(LogMessages.profileFailed(handle));
    }

    if (client.isAuthenticated) {
        try {
            const data = await client.voyagerRequest<Record<string, unknown>>(
                `/identity/profiles/${encodeURIComponent(handle)}/profileView`,
            );
            ctx.log.info(LogMessages.profileExtended(handle));
            return parseVoyagerProfile(data, profileUrl, options);
        } catch {
            ctx.log.warning(LogMessages.profileFailed(handle));
        }
    }
    return null;
}

export async function runProfiles(
    input: NormalizedInput,
    client: LinkedInClient,
    serp: SerpClient,
    ctx: RunContext,
): Promise<void> {
    if (input.profileSearchMode === 'keyword') {
        await runEntitySearch(
            {
                entity: 'people',
                queries: input.profileKeywords,
                perQuery: input.profilesPerQuery,
                location: input.profileLocation,
            },
            input,
            client,
            serp,
            ctx,
        );
        return;
    }

    const handles = input.profileUrls.map(parseProfileHandle).filter(Boolean) as string[];
    if (!handles.length) {
        ctx.log.warning('People Search enabled but no valid profile URLs/handles — skipping');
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
    ctx.log.info(`People Search total: ${pushed} record(s)`);
}