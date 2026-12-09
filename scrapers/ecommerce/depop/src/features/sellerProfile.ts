import type { ActorInput, RunContext } from '../types.js';
import type { DepopClient } from '../utils/depopClient.js';
import { mapSellerProfile } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { SELLER_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { DepopRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

export async function runSellerProfile(
    input: ActorInput,
    client: DepopClient,
    ctx: RunContext,
    state: DepopRunState,
    maxItems: number,
): Promise<void> {
    const usernames = (input.sellerUsernames ?? []).map((u) => u.replace(/^@/, '').trim()).filter(Boolean);
    if (!usernames.length) {
        ctx.log.warning(LogMessages.sellerProfileSkip);
        return;
    }

    const country = (input.country as 'US' | 'UK' | 'AU') ?? 'US';
    client.setCountry(country);

    ctx.log.info(
        `Seller Profile: ${usernames.length} seller(s), up to ${SELLER_CONCURRENCY} in parallel`,
    );

    await mapWithConcurrency(usernames, SELLER_CONCURRENCY, async (username) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.sellerProfileStart(username));

        try {
            const resolved = await client.resolveUsername(username);
            if (!resolved?.id) {
                ctx.log.warning(LogMessages.sellerNotFound(username));
                return;
            }

            let user = resolved;
            try {
                const full = await client.getUser(resolved.id);
                user = { ...resolved, ...full };
            } catch {
                /* search payload is enough */
            }

            const record = mapSellerProfile(user, country, {
                extractContacts: input.extractSellerContacts !== false,
            });
            await ctx.pushData(record, `profile:${resolved.id}`);
        } catch (e) {
            ctx.log.warning(`${LogMessages.sellerProfileFailed(username)} (${safeErrorMessage(e)})`);
        }
    });

    ctx.log.info(LogMessages.sellerProfileDone(await state.getTotalPushed()));
}
