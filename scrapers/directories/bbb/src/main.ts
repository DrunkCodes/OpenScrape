import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { LogMessages } from './utils/actorLog.js';
import { BbbClient } from './utils/bbbClient.js';
import { BbbBrowser } from './utils/bbbBrowser.js';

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
    region: 'US',
    enableBusinessSearch: true,
    searchTasks: [{ keyword: 'plumbers', location: 'New York, NY', maxResults: 10 }],
    searchMaxResults: 10,
};

const region = (input.region ?? 'US').toString().toUpperCase();
const proxyCountry = region === 'CA' ? 'CA' : 'US';

const proxyConfiguration = await Actor.createProxyConfiguration(
    input.proxyConfiguration ?? {
        useApifyProxy: true,
        apifyProxyGroups: ['RESIDENTIAL'],
        apifyProxyCountry: proxyCountry,
    },
);

const getProxyUrl = async (): Promise<string | undefined> => (await proxyConfiguration?.newUrl()) ?? undefined;

const client = new BbbClient({
    getProxyUrl,
    log: (message) => log.info(message),
});

const browser = new BbbBrowser({
    getProxyUrl,
    log: (message) => log.info(message),
});

const summary = await runActor(
    input,
    client,
    browser,
    /**
     * Stream one row to the dataset as soon as it is collected, charging the
     * PPE event per item. Returns false when the user's spending limit is hit.
     * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
     */
    async (record: DatasetRecord) => {
        try {
            return await pushDataAndCharge(record);
        } catch {
            // Budget exhausted with nothing written — stop the run gracefully.
            return false;
        }
    },
    {
        info: (msg) => log.info(msg),
        warning: (msg) => log.warning(msg),
        error: (msg) => log.error(msg),
    },
);

await browser.close();

await Actor.setValue('OUTPUT', summary);

const suffix = summary.paywall?.blocked
    ? ' (free-tier blocked)'
    : summary.paywall?.limited
      ? ' (free-tier cap applied)'
      : summary.spendingLimitReached
        ? ' (spending limit reached)'
        : '';
log.info(`Done. ${summary.totalPushed} record(s) exported${suffix}.`);

if (summary.paywall?.blocked) {
    await Actor.exit('This Actor requires a paid Apify plan. Upgrade your plan to access live BBB trust-directory data.');
} else if (summary.paywall?.limited) {
    await Actor.exit('Free tier limit reached — results were capped. Upgrade to a paid Apify plan for unlimited BBB data exports.');
} else if (summary.spendingLimitReached) {
    await Actor.exit(LogMessages.spendingLimitExit);
} else {
    await Actor.exit();
}
