import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { LogMessages } from './utils/actorLog.js';
import { FoursquareClient, resolveAccessKey } from './utils/foursquareClient.js';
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

// A useful demo even with no configuration at all.
const input = (await Actor.getInput<ActorInput>()) ?? {
    enableSearch: true,
    searchTasks: [{ query: 'coffee shops', location: 'Austin, TX', placesPerQuery: 10 }],
    placesPerQuery: 10,
    fetchPlaceDetails: true,
    maxItems: 10,
};

const country = (input.country ?? 'us').toString().trim().toLowerCase();
const proxyCountry = country === 'uk' ? 'gb' : country || 'us';

// Residential connections are used for the contact-detail lookups that visit a
// business's own website — region-correct and reliable at scale.
const proxyConfiguration = await Actor.createProxyConfiguration(
    input.proxyConfiguration ?? {
        useApifyProxy: true,
        apifyProxyGroups: ['RESIDENTIAL'],
        apifyProxyCountry: proxyCountry.toUpperCase(),
    },
);

const client = new FoursquareClient({
    apiKey: resolveAccessKey(input.foursquareApiKey),
    getProxyUrl: async () => (await proxyConfiguration?.newUrl()) ?? undefined,
});

try {
    const summary = await runActor(
        input,
        client,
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
            info: (message) => log.info(message),
            warning: (message) => log.warning(message),
            error: (message) => log.error(message),
        },
    );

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
        await Actor.exit(LogMessages.paywallBlocked);
    } else if (summary.paywall?.limited) {
        await Actor.exit(
            'Free tier limit reached — results were capped. Upgrade to a paid Apify plan for unlimited Foursquare place data exports.',
        );
    } else if (summary.spendingLimitReached) {
        await Actor.exit(LogMessages.spendingLimitExit);
    } else {
        await Actor.exit();
    }
} catch (error) {
    // Never forward a raw error — it can carry connection details or key material.
    const message = safeErrorMessage(error);
    log.error(`Actor failed: ${message}`);
    await Actor.exit({ exitCode: 1, statusMessage: message });
}
