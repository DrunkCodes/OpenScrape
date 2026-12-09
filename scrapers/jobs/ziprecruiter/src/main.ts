import { Actor, log } from 'apify';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { LogMessages } from './utils/actorLog.js';
import { PPE_RESULT_EVENT } from './utils/ppe.js';
import { isSpendingLimitReached, type ChargeResultLike } from './utils/spendingLimit.js';
import { ZipRecruiterClient } from './utils/ziprecruiterClient.js';

await Actor.init();

const input = (await Actor.getInput<ActorInput>()) ?? {
    jobKeywords: ['software engineer'],
    jobTitle: 'Software Engineer',
    jobLocation: 'New York, NY',
    jobExperienceLevels: ['internship', 'entry', 'associate', 'mid_senior', 'director', 'executive'],
    jobTypes: ['full_time', 'part_time', 'contract', 'temporary', 'internship'],
    jobRemote: ['onsite', 'remote', 'hybrid'],
    jobDatePosted: 'any',
    jobsPerQuery: 25,
    radiusMiles: 25,
    fetchJobDetails: true,
    country: 'us',
    maxItems: 10_000,
};

const country = (input.country ?? 'us').trim().toLowerCase() || 'us';

const proxyInput = {
    ...input.proxyConfiguration,
    useApifyProxy: input.proxyConfiguration?.useApifyProxy !== false,
    apifyProxyGroups: input.proxyConfiguration?.apifyProxyGroups?.length
        ? input.proxyConfiguration.apifyProxyGroups
        : ['RESIDENTIAL'],
    apifyProxyCountry: input.proxyConfiguration?.apifyProxyCountry ?? 'US',
};

const proxyConfiguration = await Actor.createProxyConfiguration(proxyInput);

const client = new ZipRecruiterClient({
    country,
    getProxyUrl: async () => (await proxyConfiguration?.newUrl()) ?? undefined,
    log: (message) => log.info(message),
});

let exitedForSpendingLimit = false;

const result = await runActor(
    input,
    client,
    async (record: DatasetRecord) => {
        // PPE: charge one `result` event per dataset item (must match Console event name).
        // pushData(item, eventName) writes the item and calls Actor.charge under the hood.
        const chargeResult = (await Actor.pushData(record, PPE_RESULT_EVENT)) as ChargeResultLike;
        return !isSpendingLimitReached(chargeResult);
    },
    {
        info: (message) => log.info(message),
        warning: (message) => log.warning(message),
        error: (message) => log.error(message),
    },
);

if (result.spendingLimitReached) {
    exitedForSpendingLimit = true;
    await Actor.exit(LogMessages.spendingLimitExit);
}

if (!exitedForSpendingLimit) {
    await Actor.exit();
}