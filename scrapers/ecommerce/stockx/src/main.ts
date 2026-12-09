import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { LogMessages } from './utils/actorLog.js';
import { StockXClient } from './utils/stockxClient.js';

export async function main(): Promise<void> {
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
        enableListingSearch: true,
        searchKeywords: ['nike air jordan 1', 'yeezy boost 350', 'new balance 550'],
        searchMaxResults: 10,
    };

    const proxyConfiguration = await Actor.createProxyConfiguration(
        input.proxyConfiguration ?? {
            useApifyProxy: true,
            apifyProxyGroups: ['RESIDENTIAL'],
            apifyProxyCountry: 'US',
        },
    );

    // A stable connection identity per catalog session: changes mid-session
    // would break the continuity of the catalog view. A replacement session
    // (used only if a view is refused) gets a fresh identity.
    const newSessionId = (): string =>
        `stockx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

    // One warmed catalog session is reused for the whole run.
    const client = new StockXClient({
        getProxyUrl: async () => {
            try {
                return (await proxyConfiguration?.newUrl(newSessionId())) ?? undefined;
            } catch {
                return undefined;
            }
        },
        log: (message) => log.info(message),
    });

    let summary;
    try {
        summary = await runActor(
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
                info: (msg) => log.info(msg),
                warning: (msg) => log.warning(msg),
                error: (msg) => log.error(msg),
            },
        );
    } finally {
        await client.close();
    }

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
        await Actor.exit('This Actor requires a paid Apify plan. Upgrade your plan to access live StockX resale data.');
    } else if (summary.paywall?.limited) {
        await Actor.exit('Free tier limit reached — results were capped. Upgrade to a paid Apify plan for unlimited sneaker and streetwear data exports.');
    } else if (summary.spendingLimitReached) {
        await Actor.exit(LogMessages.spendingLimitExit);
    } else {
        await Actor.exit();
    }
}
