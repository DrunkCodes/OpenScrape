import { Actor, log } from 'apify';
import { runActor } from './runner.js';
import type { ActorInput } from './types.js';
import { BingClient } from './utils/bingClient.js';
import { toSafeErrorMessage } from './utils/actorLog.js';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';

await Actor.init();

// PPE: the monetization event name must match Apify Console (default: `result`).
// @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
try {
    if (isPayPerEventRun()) {
        log.info(
            `Pay-per-event enabled — charging event "${process.env.PPE_EVENT_NAME || DEFAULT_PPE_EVENT_NAME}" per result.`,
        );
    }
} catch {
    /* local / non-PPE */
}

const input = (await Actor.getInput<ActorInput>()) ?? {
    enableSearch: true,
    searchTasks: [{ query: 'coffee shops', location: 'Seattle, WA' }],
    placesPerQuery: 20,
    excludeClosed: true,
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

const client = new BingClient({
    getProxyUrl: async () => (await proxyConfiguration?.newUrl()) ?? undefined,
    language: input.language,
    country: input.country,
    requestDelayMs: input.requestDelayMs,
    log: (message) => log.info(message),
});

let summary;
try {
    summary = await runActor(
        input,
        client,
        /**
         * Stream one row into the dataset and charge the PPE event per result.
         * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
         */
        async (record) => pushDataAndCharge(record),
        {
            info: (message) => log.info(message),
            warning: (message) => log.warning(message),
            error: (message) => log.error(message),
        },
    );
} catch (error) {
    // Expected, user-fixable input problems (a radius without a centre, a bad
    // webhook URL) fail the run with a clear message instead of a stack trace.
    // The message is also scrubbed of any internal detail before it is shown.
    const message = toSafeErrorMessage(error);
    log.error(message);
    await Actor.fail(message);
    throw error;
}

await Actor.setValue('OUTPUT', summary);

const paywall = summary.paywall;
log.info(
    `Done. Exported ${summary.recordCount} business(es) from ${summary.searchTasks + summary.nearbyTasks} task(s); ` +
        `${summary.detailsFetched} enriched, ${summary.emailsFound} email(s).` +
        (summary.spendingLimitReached ? ' (spending limit reached)' : '') +
        (paywall?.limited ? ' (free-tier sample)' : '') +
        (paywall?.blocked ? ' (blocked: paid plan required)' : ''),
);

if (paywall?.blocked) {
    await Actor.exit(
        'Free Apify accounts cannot export data from this Actor. Upgrade to a paid Apify plan to access Bing Maps business data.',
    );
} else if (paywall?.limited) {
    await Actor.exit('Free-tier sample exported. Upgrade to a paid Apify plan for the full dataset.');
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
