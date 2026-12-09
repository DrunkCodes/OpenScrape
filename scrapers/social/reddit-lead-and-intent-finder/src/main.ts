import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { RedditAuthManager } from './auth/redditAuth.js';
import type { ActorInput, DatasetRecord } from './types.js';
import type { CursorBackend, CursorMap } from './cursor.js';
import { runActor } from './runner.js';
import { RedditClient } from './utils/redditClient.js';

const CURSOR_STORE_KEY = 'LEAD_CURSORS';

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

const input = (await Actor.getInput<ActorInput>()) ?? {};

const proxyConfiguration = await Actor.createProxyConfiguration(
    input.proxyConfiguration ?? {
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

const cursorBackend: CursorBackend = {
    load: async () => (await Actor.getValue<CursorMap>(CURSOR_STORE_KEY)) ?? null,
    save: async (map) => {
        await Actor.setValue(CURSOR_STORE_KEY, map);
    },
};

const summary = await runActor(
    input,
    client,
    /**
     * Stream one lead + charge PPE event per item.
     * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
     */
    async (record: DatasetRecord) => pushDataAndCharge(record),
    {
        info: (message) => log.info(message),
        warning: (message) => log.warning(message),
        error: (message) => log.error(message),
    },
    cursorBackend,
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
