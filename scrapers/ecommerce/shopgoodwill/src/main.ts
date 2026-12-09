import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { LogMessages } from './utils/actorLog.js';
import { SgwClient } from './client/sgwClient.js';
import { safeErrorMessage } from './utils/safeLog.js';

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

const input = (await Actor.getInput<ActorInput>()) ?? {
    enableListingSearch: true,
    searchKeywords: ['carhartt detroit jacket', 'levis 501 jeans', 'patagonia fleece'],
    searchMaxResults: 10,
    searchSort: 'newest',
};

const proxyConfiguration = await Actor.createProxyConfiguration(
    input.proxyConfiguration ?? {
        useApifyProxy: true,
        apifyProxyGroups: ['RESIDENTIAL'],
        apifyProxyCountry: 'US',
    },
);

const client = new SgwClient({
    // Stable per-seed sessions — a seed keeps the same exit for its lifetime;
    // the client only asks for a new exit when a whole workflow attempt fails.
    getSessionUrl: async (seed) => (await proxyConfiguration?.newUrl(seed)) ?? undefined,
});

let summary;
try {
    summary = await runActor(
    input,
    client,
    /**
     * Stream one row + charge PPE event per item.
     * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
     */
    async (record: DatasetRecord) => {
        try {
            return await pushDataAndCharge(record);
        } catch {
            // Budget exhausted with nothing written — stop the run.
            return false;
        }
    },
    {
        info: (msg) => log.info(msg),
        warning: (msg) => log.warning(msg),
        error: (msg) => log.error(msg),
    },
    );
} catch (error) {
    // Single sanitized choke point — raw failures never reach the run log.
    log.error(`Run stopped early: ${safeErrorMessage(error)}`);
    await Actor.exit('The run could not be completed — please retry. If it keeps failing, check your proxy settings.');
    process.exit(1);
}

await Actor.setValue('OUTPUT', summary);
log.info(`Summary: ${JSON.stringify(summary)}`);

if (summary.paywall.blocked) {
    log.info('Upgrade to a paid Apify plan to access live thrift and resale data.');
    await Actor.exit(
        'This Actor requires a paid Apify plan. Upgrade your plan to access live Poshmark resale data.',
    );
} else if (summary.paywall.limited) {
    await Actor.exit(
        'Free tier limit reached — results were capped. Upgrade to a paid Apify plan for unlimited exports.',
    );
} else if (summary.spendingLimitReached) {
    await Actor.exit(LogMessages.spendingLimitExit);
} else {
    await Actor.exit();
}
