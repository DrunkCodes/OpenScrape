import { Actor, log } from 'apify';
import type { ActorInput } from './types.js';
import { runActor } from './runner.js';
import { EtsyClient } from './utils/etsyClient.js';
import { normalizeInput } from './normalizeInput.js';
import { proxyCountry, readProxyEnv } from './utils/proxy.js';
import { pushDataAndCharge } from './utils/ppeCharge.js';
import { LogMessages } from './utils/actorLog.js';
import { safeErrorMessage } from './utils/safeLog.js';

// Keep third-party diagnostic output out of buyer-facing logs.
log.setLevel(log.LEVELS.OFF);
const logger = { info: (message: string) => console.log(`[INFO] ${message}`),
    warning: (message: string) => console.warn(`[WARN] ${message}`), error: (message: string) => console.error(`[ERROR] ${message}`) };
try {
    await Actor.init();
    const input = normalizeInput(await Actor.getInput<ActorInput>() ?? {});
    const client = new EtsyClient({ getProxyUrl: async () => {
        if (!Actor.isAtHome()) return readProxyEnv(input.country);
        const settings: Record<string, unknown> = input.proxyConfiguration ? { ...input.proxyConfiguration } : {
            useApifyProxy: true, apifyProxyGroups: ['RESIDENTIAL'],
        };
        if (settings.useApifyProxy !== false && Array.isArray(settings.apifyProxyGroups) && settings.apifyProxyGroups.includes('RESIDENTIAL')) {
            settings.apifyProxyCountry = proxyCountry(input.country);
        }
        const configuration = await Actor.createProxyConfiguration(settings);
        return await configuration?.newUrl() ?? undefined;
    } });
    const summary = await runActor(input, client, pushDataAndCharge, logger);
    await Actor.setValue('OUTPUT', summary);
    if (summary.paywall.blocked) await Actor.exit(LogMessages.blocked);
    else if (summary.paywall.limited) await Actor.exit('Free trial complete — upgrade your Apify plan for full Etsy exports.');
    else if (summary.spendingLimitReached) await Actor.exit(LogMessages.spendingLimitExit);
    else if (summary.failedTasks) await Actor.fail('Some enabled features could not finish. Review the saved results and try again.');
    else await Actor.exit(`Finished — ${summary.totalPushed} record(s) saved.`);
} catch (error) {
    await Actor.fail(safeErrorMessage(error));
}
