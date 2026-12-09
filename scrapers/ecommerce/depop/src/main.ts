import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { LogMessages } from './utils/actorLog.js';
import { DepopClient } from './utils/depopClient.js';
import { ClearanceProvider } from './utils/clearanceProvider.js';
import { safeFatalMessage } from './utils/safeLog.js';

await Actor.init();

let clearanceProvider: ClearanceProvider | null = null;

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

try {
    const input = (await Actor.getInput<ActorInput>()) ?? {
        enableListingSearch: true,
        searchKeywords: ['vintage jeans'],
        searchMaxResults: 10,
        searchSort: 'newest',
        country: 'US',
    };

    const country = (input.country ?? 'US').toString().toUpperCase();
    const proxyCountry = country === 'UK' ? 'GB' : country;

    const proxyConfiguration = await Actor.createProxyConfiguration(
        input.proxyConfiguration ?? {
            useApifyProxy: true,
            apifyProxyGroups: ['RESIDENTIAL'],
            apifyProxyCountry: proxyCountry,
        },
    );

    const depopCountry = (country === 'UK' || country === 'AU' ? country : 'US') as 'US' | 'UK' | 'AU';

    // Hybrid mode is on by default: a headless browser obtains the session cookie,
    // then standard requests reuse it on the same exit IP and user agent.
    // Set HYBRID_FETCH=0 (or BROWSER_FETCH=0) to use plain requests only.
    const hybridDisabled = process.env.HYBRID_FETCH === '0' || process.env.BROWSER_FETCH === '0';
    const warmup = !hybridDisabled
        ? new ClearanceProvider({
              getProxyUrl: async (sessionId) => (await proxyConfiguration?.newUrl(sessionId)) ?? undefined,
              country: depopCountry,
              log: (message) => log.info(message),
          })
        : null;
    clearanceProvider = warmup;

    const client = new DepopClient({
        getProxyUrl: async (sessionId) => (await proxyConfiguration?.newUrl(sessionId)) ?? undefined,
        country: depopCountry,
        // Each session is a separate exit IP, so retries sample new addresses.
        sessionCount: 6,
        // Apify runs from datacenter IPs, so a direct request only wastes time.
        allowDirectFallback: false,
        getClearance: warmup ? (sessionId, proxyUrl) => warmup.get(sessionId, proxyUrl) : undefined,
        invalidateClearance: warmup ? (sessionId) => warmup.invalidate(sessionId) : undefined,
        log: (message) => log.info(message),
    });

    const result = await runActor(
        input,
        client,
        /**
         * Stream one row + charge PPE event per item.
         * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
         */
        async (record: DatasetRecord) => {
            try {
                return await pushDataAndCharge(record);
            } catch {
                // Budget exhausted with nothing written — stop the run.
                return false;
            }
        },
        {
            info: (msg) => log.info(msg),
            warning: (msg) => log.warning(msg),
            error: (msg) => log.error(msg),
        },
    );

    await clearanceProvider?.close();

    await Actor.setValue('OUTPUT', {
        status: result.blocked ? 'blocked' : result.spendingLimitReached ? 'spending-limit' : 'completed',
        totalResults: result.totalPushed,
        datasetId: Actor.getEnv().defaultDatasetId ?? null,
        finishedAt: new Date().toISOString(),
        paywall: result.paywall ?? null,
    });

    if (result.blocked) {
        await Actor.exit(LogMessages.freeTierBlockedExit);
    } else if (result.spendingLimitReached) {
        await Actor.exit(LogMessages.spendingLimitExit);
    } else {
        await Actor.exit();
    }
} catch (error) {
    await clearanceProvider?.close().catch(() => undefined);
    log.error(safeFatalMessage(error));
    await Actor.exit({ exitCode: 1 });
}
