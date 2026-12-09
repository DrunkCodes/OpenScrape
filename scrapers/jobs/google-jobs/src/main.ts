import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, pushDataAndCharge } from './utils/ppeCharge.js';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { CareersClient } from './utils/careersClient.js';
import { JobsClient } from './utils/jobsClient.js';
import { closeSharedBrowser } from './utils/playwrightLaunch.js';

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
    enableJobSearch: true,
    jobKeywords: ['software engineer'],
    jobLocation: 'United States',
    jobsPerQuery: 25,
    proxyConfiguration: {
        useApifyProxy: true,
        apifyProxyGroups: ['RESIDENTIAL'],
        apifyProxyCountry: 'US',
    },
};

const jobsClient = new JobsClient({
    log: (message) => log.info(message),
    domain: input.domain ?? 'google.com',
});

const careersClient = input.enableGoogleCareers || input.enableCareers
    ? new CareersClient({
        headless: true,
        log: (message) => log.info(message),
    })
    : undefined;

let exitedForSpendingLimit = false;

try {
    const result = await runActor(
        input,
        { jobs: jobsClient, careers: careersClient },
        async (record: DatasetRecord) => {
            // Runner expects ChargeResultLike (not boolean) for spend-limit tracking.
            const canContinue = await pushDataAndCharge(record);
            if (!canContinue) {
                return { eventChargeLimitReached: true, chargedCount: 0 };
            }
            return { chargedCount: 1 };
        },
        {
            info: (message) => log.info(message),
            warning: (message) => log.warning(message),
            error: (message) => log.error(message),
        },
    );

    if (result.spendingLimitReached) {
        exitedForSpendingLimit = true;
        await Actor.exit('Maximum cost per run reached — finished gracefully.');
    }
} finally {
    await closeSharedBrowser();
}

if (!exitedForSpendingLimit) {
    await Actor.exit();
}