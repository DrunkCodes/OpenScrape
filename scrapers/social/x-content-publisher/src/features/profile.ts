/**
 * PROFILE: update fields (name/bio/location/website), avatar, banner.
 */

import { WRITE_PATHS } from '../config/constants.js';
import type { WriteClient } from '../clients/writeClient.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { runAction, textPreview, type RunState } from './shared.js';

export async function runProfile(
    input: NormalizedInput,
    client: WriteClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    // --- Update profile fields ---
    const fields: Record<string, string> = {};
    if (input.profileName) fields.name = input.profileName;
    if (input.profileBio) fields.bio = input.profileBio;
    if (input.profileLocation) fields.location = input.profileLocation;
    if (input.profileWebsite) fields.website = input.profileWebsite;

    if (Object.keys(fields).length > 0) {
        await runAction(
            ctx,
            state,
            {
                actionType: 'update_profile',
                inputRef: Object.keys(fields).join(','),
                plannedRequest: {
                    endpoint: 'profile/update',
                    fields: { ...fields, bio: fields.bio ? textPreview(fields.bio, 80) : undefined },
                },
            },
            async () => {
                const raw = await client.post(WRITE_PATHS.profileUpdate, fields);
                return { raw };
            },
        );
    }

    // --- Avatar ---
    if (input.avatarUrl) {
        await runAction(
            ctx,
            state,
            {
                actionType: 'update_avatar',
                inputRef: input.avatarUrl,
                plannedRequest: { endpoint: 'profile/avatar', media: { url: input.avatarUrl } },
            },
            async () => {
                const raw = await client.post(WRITE_PATHS.profileAvatar, { media: { url: input.avatarUrl } });
                return { raw };
            },
        );
    }

    // --- Banner ---
    if (input.bannerUrl) {
        await runAction(
            ctx,
            state,
            {
                actionType: 'update_banner',
                inputRef: input.bannerUrl,
                plannedRequest: { endpoint: 'profile/banner', media: { url: input.bannerUrl } },
            },
            async () => {
                const raw = await client.post(WRITE_PATHS.profileBanner, { media: { url: input.bannerUrl } });
                return { raw };
            },
        );
    }
}
