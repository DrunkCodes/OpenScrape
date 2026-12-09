/**
 * Apify entry point.
 *
 * Actor.init → read input → connection → run → OUTPUT summary → exit.
 * Every log line passes through `scrub` so nothing about how data is obtained
 * can reach the run log.
 */

import { Actor, log } from 'apify';
import { CollectionClient } from './client.js';
import { InputValidationError } from './normalizeInput.js';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord, RunLogger } from './types.js';
import { pacerFromEnv } from './utils/pool.js';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { LogMessages, scrub } from './utils/safeLog.js';

await Actor.init();

const safeLog: RunLogger = {
    info: (message) => log.info(scrub(message)),
    warning: (message) => log.warning(scrub(message)),
    error: (message) => log.error(scrub(message)),
};

try {
    if (isPayPerEventRun()) {
        safeLog.info(
            `Pay-per-event enabled — charging event "${process.env.PPE_EVENT_NAME || DEFAULT_PPE_EVENT_NAME}" per result.`,
        );
    }
} catch {
    /* local / non-PPE */
}

const input =
    (await Actor.getInput<ActorInput>()) ??
    ({
        collectListings: true,
        locations: ['Austin, TX'],
        adults: 2,
        maxItems: 200,
        maxListings: 200,
    } satisfies ActorInput);

const proxyInput = {
    ...input.proxyConfiguration,
    useApifyProxy: input.proxyConfiguration?.useApifyProxy !== false,
    apifyProxyGroups: input.proxyConfiguration?.apifyProxyGroups?.length
        ? input.proxyConfiguration.apifyProxyGroups
        : ['RESIDENTIAL'],
    apifyProxyCountry: input.proxyConfiguration?.apifyProxyCountry ?? 'US',
};

const proxyConfiguration = await Actor.createProxyConfiguration(proxyInput);

const pacer = pacerFromEnv();

const client = new CollectionClient({
    getProxyUrl: async () => (await proxyConfiguration?.newUrl()) ?? undefined,
    maxRetries: input.maxRetries ?? 3,
    pacer,
    onRetry: () => safeLog.info(LogMessages.requestRetry),
    onSuccess: () => pacer.noteSuccess(),
    onBusy: () => pacer.noteBusy(),
});

let summary: Awaited<ReturnType<typeof runActor>>;
try {
    summary = await runActor(
        input,
        client,
        async (record: DatasetRecord) => {
            await pushDataAndCharge(record);
        },
        safeLog,
    );
} catch (error) {
    // An input problem should end the run cleanly with a clear status message,
    // never as a system error. Anything else becomes a fixed, user-safe sentence.
    if (error instanceof InputValidationError) {
        safeLog.warning(error.message);
        await Actor.exit(error.message);
    }
    safeLog.error('The run could not start. Please review the input and try again.');
    await Actor.exit('The run could not start. Please review the input and try again.');
    throw error;
}

await Actor.setValue('OUTPUT', summary);

const exported = summary.listingsExported + summary.hostsExported;
safeLog.info(
    `Done. Exported ${exported} row(s)` +
        (summary.listingsExported ? ` (${summary.listingsExported} listing(s))` : '') +
        (summary.hostsExported ? ` (${summary.hostsExported} host(s))` : '') +
        (summary.hostDetailsAttached ? `; host details attached for ${summary.hostDetailsAttached}` : '') +
        (summary.spendingLimitReached ? ' (spending limit reached)' : '') +
        (summary.freeTierLimitReached ? ' (free-tier sample cap applied)' : '') +
        (summary.paywall.blocked ? ' (free-tier blocked)' : ''),
);

if (summary.paywall.blocked) {
    await Actor.exit(
        'This Actor requires a paid Apify plan. Free accounts cannot access the data — upgrade to a paid plan to run it.',
    );
} else if (summary.freeTierLimitReached) {
    await Actor.exit(
        'Free plan sample complete — results were capped. Upgrade to a paid Apify plan for full, unlimited results.',
    );
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else if (exported === 0) {
    await Actor.exit(
        'No results were collected. Check the market name, stay window, or your connection settings, then run again.',
    );
} else {
    await Actor.exit();
}
