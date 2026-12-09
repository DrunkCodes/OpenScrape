import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, pushDataAndCharge } from './utils/ppeCharge.js';
import { resolveCaptchaApiKey } from './config/captcha.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { AmazonHttpClient } from './utils/httpClient.js';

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

const input = (await Actor.getInput<ActorInput>()) ?? { enableProductSearch: true, searchKeywords: ['wireless mouse'] };

const proxyConfiguration = await Actor.createProxyConfiguration(
    input.proxyConfiguration ?? {
        useApifyProxy: true,
        apifyProxyGroups: ['RESIDENTIAL'],
        apifyProxyCountry: input.country ?? input.searchCountry ?? 'US',
    },
);

const twoCaptchaApiKey = resolveCaptchaApiKey();
if (twoCaptchaApiKey) {
    log.info('2Captcha solving enabled (TWOCAPTCHA_API_KEY configured)');
}

const client = new AmazonHttpClient({
    proxyConfiguration: proxyConfiguration ?? undefined,
    headless: process.env.APIFY_HEADLESS !== '0',
    twoCaptchaApiKey,
    log: (msg) => log.info(msg),
});

await runActor(
    input,
    client,
    async (record: DatasetRecord) => { await pushDataAndCharge(record); },
    {
        info: (msg) => log.info(msg),
        warning: (msg) => log.warning(msg),
        error: (msg) => log.error(msg),
    },
);

await Actor.exit();
