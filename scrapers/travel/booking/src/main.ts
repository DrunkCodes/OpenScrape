import { Actor, log } from 'apify';
import { BookingClient } from './clients/bookingClient.js';
import { DESTINATION_CONCURRENCY } from './config/constants.js';
import { ValidationError, runActor } from './runner.js';
import type { ActorInput, DatasetRecord, WebhookFormat } from './types.js';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { sendWebhook } from './utils/webhook.js';

await Actor.init();

try {
    // PPE: the monetization event name must match the one configured in Apify
    // Console (default: `result`).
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
        enableListingDiscovery: true,
        listingTasks: [{ destination: 'Lisbon, Portugal', maxItems: 30 }],
    };

    const proxyInput = {
        ...input.proxyConfiguration,
        useApifyProxy: input.proxyConfiguration?.useApifyProxy !== false,
        apifyProxyGroups: input.proxyConfiguration?.apifyProxyGroups?.length
            ? input.proxyConfiguration.apifyProxyGroups
            : ['RESIDENTIAL'],
        apifyProxyCountry: input.proxyConfiguration?.apifyProxyCountry ?? 'US',
    };

    const proxyConfiguration = await Actor.createProxyConfiguration(proxyInput);

    const client = new BookingClient({
        getProxyUrl: async () => (await proxyConfiguration?.newUrl()) ?? undefined,
        log: (message) => log.info(message),
        sessionPoolSize: DESTINATION_CONCURRENCY,
    });

    const webhookUrl = (input.webhookUrl ?? '').trim();
    const webhookFormat: WebhookFormat = input.webhookFormat === 'slack' ? 'slack' : 'json';
    if (webhookUrl) {
        log.info('Webhook enabled — records are saved to the dataset and also POSTed to your URL.');
    }

    const summary = await runActor(
        input,
        client,
        async (record: DatasetRecord) => {
            const canContinue = await pushDataAndCharge(record);
            if (webhookUrl) await sendWebhook(record, webhookUrl, webhookFormat, (message) => log.warning(message));
            return canContinue;
        },
        {
            info: (message) => log.info(message),
            warning: (message) => log.warning(message),
            error: (message) => log.error(message),
        },
    );

    await Actor.setValue('OUTPUT', summary);

    log.info(
        `Done. Exported ${summary.totalRecords} record(s)` +
            (summary.paywall.limited ? ' (free-plan cap applied)' : '') +
            (summary.paywall.blocked ? ' (paid plan required)' : '') +
            (summary.spendingLimitReached ? ' (spending limit reached)' : '') +
            '.',
    );

    if (summary.paywall.blocked) {
        log.warning('Upgrade to a paid Apify plan to access the data.');
        await Actor.exit(
            'This Actor requires a paid Apify plan. Free accounts cannot access the data — upgrade your Apify plan to get full, unlimited results.',
        );
    } else if (summary.paywall.limited) {
        await Actor.exit(
            'Free plan limit reached — you received a small sample. Upgrade to a paid Apify plan for full, unlimited results.',
        );
    } else if (summary.spendingLimitReached) {
        await Actor.exit('Spending limit for this run reached — finished gracefully.');
    } else {
        await Actor.exit();
    }
} catch (error) {
    // Only our own user-facing input problems may be shown verbatim.
    if (error instanceof ValidationError) {
        log.warning(error.message);
        await Actor.exit(error.message);
    } else {
        // Never surface a raw failure (addresses, hosts, parameters, stack traces).
        log.error('Something went wrong — finishing gracefully.');
        await Actor.exit('The run ended early. Please check your input and try again.');
    }
}
