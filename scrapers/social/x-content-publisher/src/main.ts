import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { runActor } from './runner.js';
import type { ActorInput } from './types.js';

await Actor.init();

// PPE: monetization event name must match Apify Console (default: `result`).
// @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
try {
    if (isPayPerEventRun()) {
        log.info(
            `Pay-per-event enabled — charging event "${process.env.PPE_EVENT_NAME || DEFAULT_PPE_EVENT_NAME}" per result`,
        );
    }
} catch {
    /* local / non-PPE */
}

const rawInput = (await Actor.getInput<ActorInput>()) ?? ({} as ActorInput);

const summary = await runActor(
    rawInput,
    /**
     * Stream one action result + charge PPE event per item.
     * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
     */
    async (record) => pushDataAndCharge(record),
    {
        info: (msg) => log.info(msg),
        warning: (msg) => log.warning(msg),
        error: (msg) => log.error(msg),
    },
);

await Actor.setValue('OUTPUT', summary);

log.info(
    `Done — ${summary.plannedActions} action(s): ` +
        `${summary.statusCounts.success} success, ${summary.statusCounts.failed} failed, ` +
        `${summary.statusCounts.skipped} skipped.` +
        (summary.spendingLimitReached ? ' (spending limit reached)' : ''),
);

if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
