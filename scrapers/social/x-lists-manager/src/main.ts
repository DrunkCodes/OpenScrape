import { Actor, log } from 'apify';
import { runActor } from './runner.js';
import type { ActorInput } from './types.js';
import { UPGRADE_MESSAGE, resolvePaywall } from './utils/paywall.js';
import { DEFAULT_PPE_EVENT_NAME, pushDataAndCharge } from './utils/ppeCharge.js';

await Actor.init();

// PPE: monetization event name must match Apify Console (default: `result`).
// @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
try {
    if (Actor.getChargingManager().getPricingInfo().isPayPerEvent) {
        log.info(
            `Pay-per-event enabled — charging event "${process.env.PPE_EVENT_NAME || DEFAULT_PPE_EVENT_NAME}" per result`,
        );
    }
} catch {
    /* local / non-PPE */
}

const rawInput = (await Actor.getInput<ActorInput>()) ?? ({} as ActorInput);

// Paid-only gate: free-plan accounts get no data; paying users run unrestricted.
// Absent platform env vars → local/dev run → no gating.
const paywall = resolvePaywall();
if (!paywall.detected) {
    log.info('No platform pay status found — local/non-platform run, no gating.');
} else if (paywall.isPaying) {
    log.info('Paying user — full output.');
}

const summary = await runActor(
    rawInput,
    // Charge + push each row (Actor.charge / pushData with eventName).
    // Returns false when the user's max spend for this run is exhausted.
    async (record) => pushDataAndCharge(record),
    {
        info: (msg) => log.info(msg),
        warning: (msg) => log.warning(msg),
        error: (msg) => log.error(msg),
    },
    paywall,
);

await Actor.setValue('OUTPUT', summary);

if (summary.paywall?.blocked) {
    log.warning(UPGRADE_MESSAGE);
    await Actor.exit(`Free accounts are blocked — ${UPGRADE_MESSAGE}`);
}

log.info(
    `Done — mode(s): ${summary.mode.join(', ') || 'none'}; ` +
        `${summary.recordsPushed} record(s) pushed across ${summary.listCount} list(s); ` +
        `${summary.upstreamRequestCount} upstream request(s)` +
        (summary.spendingLimitReached ? '; stopped: spending limit reached' : '') +
        (summary.freeTierCapped ? '; stopped: free-tier sample cap reached' : '') +
        (summary.stoppedEarly && !summary.spendingLimitReached && !summary.freeTierCapped
            ? '; stopped early'
            : '') +
        '.',
);

if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
