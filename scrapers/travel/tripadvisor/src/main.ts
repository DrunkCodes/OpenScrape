import { Actor, log } from 'apify';
import { TripadvisorClient } from './clients/tripadvisorClient.js';
import { runActor } from './runner.js';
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
        listingTasks: [{ category: 'restaurant', location: 'New York', maxItems: 25 }],
        enrichListings: true,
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

    const client = new TripadvisorClient({
        // A fresh route per attempt: one slow route can never hold the run up.
        getProxyUrl: async () => (await proxyConfiguration?.newUrl()) ?? undefined,
        log: (message) => log.info(message),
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
            (summary.timeLimitReached ? ' (run time limit reached)' : '') +
            (summary.marketsWithoutResults.length
                ? ` (no results for: ${summary.marketsWithoutResults.join(', ')})`
                : '') +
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
    } else if (summary.timeLimitReached) {
        await Actor.exit(
            'Run time limit reached — the results collected so far were saved. Raise the timeout or run again to collect more.',
        );
    } else if (summary.totalRecords === 0) {
        await Actor.exit(
            'No results were collected. Please re-run the Actor, or check the market name and try a different one.',
        );
    } else if (summary.marketsWithoutResults.length) {
        await Actor.exit(
            `Exported ${summary.totalRecords} record(s). Some markets returned nothing — re-run the Actor, or try a different market name.`,
        );
    } else {
        await Actor.exit();
    }
} catch {
    // Never surface a raw failure (URLs, hosts, parameters, stack traces).
    log.error('Something went wrong — finishing gracefully.');
    await Actor.exit('The run ended early. Please check your input and try again.');
}
