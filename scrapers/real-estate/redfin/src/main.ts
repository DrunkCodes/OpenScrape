import { Actor, log } from 'apify';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { ListingClient } from './utils/listingClient.js';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { describeRouting, readProxyEnv } from './utils/proxy.js';
import { safeErrorMessage } from './utils/safeLog.js';

await Actor.init();

// Monetization: the event name must match Apify Console (default: `result`).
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

const input = (await Actor.getInput<ActorInput>()) ?? {
    searchLocations: ['Austin, TX'],
    maxResultsPerSearch: 20,
    enableLeadDetails: true,
    maxItems: 20,
};

const proxyConfig = readProxyEnv();
if (proxyConfig) {
    log.info(describeRouting(proxyConfig));
} else {
    log.warning('No connection pool configured — results may be limited.');
}

const client = new ListingClient({
    proxyConfig,
    log: {
        info: (message) => log.info(message),
        warning: (message) => log.warning(message),
        error: (message) => log.error(message),
    },
});

try {
    const summary = await runActor(
        input,
        client,
        async (record: DatasetRecord) => pushDataAndCharge(record),
        {
            info: (message) => log.info(message),
            warning: (message) => log.warning(message),
            error: (message) => log.error(message),
        },
    );

    await client.close();
    // Transparency: the free-tier decision is part of the run output, not just the logs.
    await Actor.setValue('OUTPUT', summary);

    log.info(
        `Done. ${summary.listingsExported} listing(s) exported; ` +
            `${summary.leadDetailsFound} with lead details` +
            (summary.spendingLimitReached ? ' (run cost limit reached)' : '') +
            (summary.paywall?.limited ? ' (free-tier cap applied)' : '') +
            (summary.paywall?.blocked ? ' (free-tier blocked)' : ''),
    );

    if (summary.paywall?.blocked) {
        await Actor.exit(
            'This Actor is paid only. Free Apify accounts cannot access the data — upgrade to a paid Apify plan to run it.',
        );
    } else if (summary.paywall?.limited) {
        await Actor.exit(
            'Free tier limit reached — results were capped. Upgrade to a paid Apify plan for unlimited exports.',
        );
    } else if (summary.spendingLimitReached) {
        await Actor.exit('The maximum cost set for this run was reached — finished gracefully.');
    } else {
        await Actor.exit();
    }
} catch (error) {
    // Never surface a raw error — always the fixed, user-facing sentence.
    log.error(safeErrorMessage(error));
    await client.close();
    await Actor.exit('The run could not be completed. Please check your input and try again.');
}
