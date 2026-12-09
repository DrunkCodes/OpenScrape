import type { ActorInput, RunContext } from '../types.js';
import type { PolymarketClient } from '../utils/polymarketClient.js';
import { mapTraderProfile } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const WALLET_RE = /^0x[a-fA-F0-9]{40}$/;

export async function runWalletProfile(
    input: ActorInput,
    client: PolymarketClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const wallets = (input.walletAddresses ?? []).map((w) => w.trim()).filter(Boolean);
    if (!wallets.length) {
        ctx.log.warning(LogMessages.walletProfileSkip);
        return;
    }

    await mapWithConcurrency(wallets, SELLER_CONCURRENCY, async (wallet) => {
        if (!(await state.canContinue(maxItems))) return;
        if (!WALLET_RE.test(wallet)) {
            ctx.log.warning(`Skipping invalid wallet address: ${wallet.slice(0, 18)}…`);
            return;
        }
        ctx.log.info(LogMessages.walletProfileStart(wallet));
        const data = await client.getWalletProfile(wallet);
        if (!data) {
            // No public profile for this wallet — still save a minimal row, never drop.
            ctx.log.warning(LogMessages.walletProfileFailed(wallet));
            const ok = await ctx.pushData(
                {
                    featureType: 'wallet_profile',
                    scrapedAt: new Date().toISOString(),
                    url: `https://polymarket.com/profile/${wallet}`,
                    wallet: wallet.toLowerCase(),
                    pseudonym: null,
                    display_name: null,
                    bio: null,
                    verified: null,
                    taker_tier_name: null,
                    weighted_volume: null,
                    created_at: null,
                },
                `profile:${wallet.toLowerCase()}`,
            );
            if (!ok) return;
            return;
        }
        const ok = await ctx.pushData(mapTraderProfile(data, wallet), `profile:${wallet.toLowerCase()}`);
        if (!ok) return;
    });
    ctx.log.info(LogMessages.walletProfileDone(await state.getTotalPushed()));
}
