import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { runKeywordMonitor } from './features/keywordMonitor.js';
import { normalizeInput, validateInput } from './normalizeInput.js';
import { RedditAuthManager } from './auth/redditAuth.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { CursorStore, NullCursorStore } from './utils/stateStore.js';
import { RedditClient } from './utils/redditClient.js';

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

const rawInput = (await Actor.getInput<ActorInput>()) ?? {};
const input = normalizeInput(rawInput);

const validationError = validateInput(input);
if (validationError) {
    log.warning(validationError);
    await Actor.exit();
    process.exit(0);
}

const proxyConfiguration = await Actor.createProxyConfiguration(
    rawInput.proxyConfiguration ?? {
        useApifyProxy: true,
        apifyProxyGroups: ['RESIDENTIAL'],
        apifyProxyCountry: 'US',
    },
);

const auth = new RedditAuthManager({
    getProxyUrl: async () => (await proxyConfiguration?.newUrl()) ?? undefined,
    redditClientId: input.redditClientId,
    redditClientSecret: input.redditClientSecret,
    log: (message) => log.info(message),
});

const client = new RedditClient({
    auth,
    getProxyUrl: async () => (await proxyConfiguration?.newUrl()) ?? undefined,
    log: (message) => log.info(message),
});

const cursorStore = input.runMode === 'scheduled_monitor' ? new CursorStore() : new NullCursorStore();
await cursorStore.init();

const summary = await runKeywordMonitor(
    input,
    client,
    {
        /**
         * Stream one match + charge PPE event per item.
         * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
         */
        pushData: async (record: DatasetRecord) => pushDataAndCharge(record),
        log: {
            info: (message) => log.info(message),
            warning: (message) => log.warning(message),
            error: (message) => log.error(message),
        },
    },
    cursorStore,
);

try {
    await Actor.setValue('OUTPUT', summary);
} catch {
    /* best-effort */
}

if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
