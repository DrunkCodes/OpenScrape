import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, pushDataAndCharge } from './utils/ppeCharge.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { WayfairHttpClient } from './utils/httpClient.js';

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

const input = (await Actor.getInput<ActorInput>()) ?? { enableProductSearch: true, searchKeywords: ['sofa'] };

const proxyConfiguration = await Actor.createProxyConfiguration(
  input.proxyConfiguration ?? {
    useApifyProxy: true,
    apifyProxyGroups: ['RESIDENTIAL'],
    apifyProxyCountry: input.country ?? 'US',
  },
);

const client = new WayfairHttpClient({
  proxyConfiguration: proxyConfiguration ?? undefined,
  headless: process.env.APIFY_HEADLESS !== '0',
  twoCaptchaApiKey: process.env.TWOCAPTCHA_API_KEY,
  log: (msg) => log.info(msg),
});

await runActor(
  input,
  client,
  async (record: DatasetRecord) => { await pushDataAndCharge(record); },
  { info: (m) => log.info(m), warning: (m) => log.warning(m), error: (m) => log.error(m) },
);

await Actor.exit();
