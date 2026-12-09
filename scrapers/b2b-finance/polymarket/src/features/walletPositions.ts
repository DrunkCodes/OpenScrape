import type { ActorInput, RunContext } from '../types.js';
import type { PolymarketClient } from '../utils/polymarketClient.js';
import { mapWalletPosition } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const WALLET_RE = /^0x[a-fA-F0-9]{40}$/;

export async function runWalletPositions(
    input: ActorInput,
    client: PolymarketClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const wallets = (input.walletAddresses ?? []).map((w) => w.trim()).filter(Boolean);
    if (!wallets.length) {
        ctx.log.warning(LogMessages.walletPositionsSkip);
        return;
    }
    const max = Math.min(Math.max(input.positionsMaxPerWallet ?? 50, 1), 200);

    await mapWithConcurrency(wallets, SELLER_CONCURRENCY, async (wallet, idx) => {
        if (!(await state.canContinue(maxItems))) return;
        if (idx > 0) await jitterPause();
        if (!WALLET_RE.test(wallet)) {
            ctx.log.warning(`Skipping invalid wallet address: ${wallet.slice(0, 18)}…`);
            return;
        }
        ctx.log.info(LogMessages.walletPositionsStart(wallet));
        const rows = await client.getWalletPositions(wallet, max);
        let position = 0;
        for (const row of rows.slice(0, max)) {
            if (!(await state.canContinue(maxItems))) return;
            position += 1;
            const record = mapWalletPosition(row, wallet, position);
            const ok = await ctx.pushData(
                record,
                `positions:${wallet.toLowerCase()}:${String(row.conditionId ?? row.slug ?? position)}`,
            );
            if (!ok) return;
        }
    });
    ctx.log.info(LogMessages.walletPositionsDone(await state.getTotalPushed()));
}
