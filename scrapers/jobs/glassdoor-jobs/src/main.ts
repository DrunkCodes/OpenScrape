import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, pushDataAndCharge } from './utils/ppeCharge.js';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { GlassdoorClient } from './utils/glassdoorClient.js';

try {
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

    const input = (await Actor.getInput<ActorInput>()) ?? {
        jobKeywords: ['software engineer'],
        jobLocation: 'United States',
        fetchJobDetails: true,
    };

    const proxyConfiguration = await Actor.createProxyConfiguration(
        input.proxyConfiguration ?? {
            useApifyProxy: true,
            apifyProxyGroups: ['RESIDENTIAL'],
            apifyProxyCountry: 'US',
        },
    );

    const client = new GlassdoorClient({
        getProxyUrl: async () => (await proxyConfiguration?.newUrl()) ?? undefined,
        countryId: input.countryId ?? 1,
        log: (message) => log.info(message),
    });

    await runActor(
        input,
        client,
        async (record: DatasetRecord) => { await pushDataAndCharge(record); },
        {
            info: (message) => log.info(message),
            warning: (message) => log.warning(message),
            error: (message) => log.error(message),
        },
    );
} catch {
    log.error('Run failed — please check your input and connection settings, then try again.');
    process.exitCode = 1;
}

await Actor.exit();