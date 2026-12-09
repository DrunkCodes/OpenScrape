import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { runActor } from './runner.js';
import type { ActorInput, FundingRecord } from './types.js';
import { NewsClient } from './utils/newsClient.js';
import { proxyFromConfiguration } from './utils/proxy.js';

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
    enableRecentlyFunded: true,
    maxRecentlyFunded: 10,
};

const proxyInput = {
    ...input.proxyConfiguration,
    useApifyProxy: input.proxyConfiguration?.useApifyProxy !== false,
    apifyProxyGroups: input.proxyConfiguration?.apifyProxyGroups?.length
        ? input.proxyConfiguration.apifyProxyGroups
        : ['RESIDENTIAL'],
    apifyProxyCountry: input.proxyConfiguration?.apifyProxyCountry ?? 'US',
};

const proxyConfiguration = await Actor.createProxyConfiguration(proxyInput);

const client = new NewsClient({
    proxy: proxyFromConfiguration(proxyConfiguration),
    log: (message) => log.info(message),
});

const summary = await runActor(
    input,
    client,
    /**
     * Stream one row + charge PPE event per item, as it is collected.
     * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
     */
    async (record: FundingRecord) => pushDataAndCharge(record),
    {
        info: (message) => log.info(message),
        warning: (message) => log.warning(message),
        error: (message) => log.error(message),
    },
);

await Actor.setValue('OUTPUT', summary);

log.info(
    `Done. ${summary.companiesCollected} compan${summary.companiesCollected === 1 ? 'y' : 'ies'} collected from ${summary.storiesRead} stor${summary.storiesRead === 1 ? 'y' : 'ies'}; ` +
        `cap ${summary.maxItems}.` +
        (summary.spendingLimitReached ? ' (spending limit reached)' : '') +
        (summary.paywall?.limited ? ' (free-tier cap applied)' : '') +
        (summary.paywall?.blocked ? ' (free-tier blocked)' : ''),
);

if (summary.paywall?.blocked) {
    log.info('Upgrade to a paid Apify plan to access the data.');
    await Actor.exit('This Actor requires a paid Apify plan. Free accounts cannot access the data — upgrade to run it.');
} else if (summary.paywall?.limited) {
    await Actor.exit('Free tier limit reached — results were capped. Upgrade to a paid plan for full, unlimited data.');
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
