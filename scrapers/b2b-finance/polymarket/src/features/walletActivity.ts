import type { ActorInput, RunContext } from '../types.js';
import type { PolymarketClient } from '../utils/polymarketClient.js';
import { mapWalletActivity } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const WALLET_RE = /^0x[a-fA-F0-9]{40}$/;

export async function runWalletActivity(
    input: ActorInput,
    client: PolymarketClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const wallets = (input.walletAddresses ?? []).map((w) => w.trim()).filter(Boolean);
    if (!wallets.length) {
        ctx.log.warning(LogMessages.walletActivitySkip);
        return;
    }
    const max = Math.min(Math.max(input.activityMaxPerWallet ?? 50, 1), 500);

    await mapWithConcurrency(wallets, SELLER_CONCURRENCY, async (wallet, idx) => {
        if (!(await state.canContinue(maxItems))) return;
        if (idx > 0) await jitterPause();
        if (!WALLET_RE.test(wallet)) {
            ctx.log.warning(`Skipping invalid wallet address: ${wallet.slice(0, 18)}…`);
            return;
        }
        ctx.log.info(LogMessages.walletActivityStart(wallet, max));
        let offset = 0;
        let position = 0;
        while (position < max && (await state.canContinue(maxItems))) {
            const rows = await client.getWalletActivity(wallet, Math.min(500, max - position), offset);
            if (!rows.length) break;
            for (const row of rows) {
                if (position >= max || !(await state.canContinue(maxItems))) break;
                position += 1;
                const record = mapWalletActivity(row, wallet, position);
                const ok = await ctx.pushData(
                    record,
                    `activity:${wallet.toLowerCase()}:${String(row.transactionHash ?? row.timestamp ?? position)}`,
                );
                if (!ok) return;
            }
            if (rows.length < 100) break;
            offset += rows.length;
            await jitterPause();
        }
    });
    ctx.log.info(LogMessages.walletActivityDone(await state.getTotalPushed()));
}
