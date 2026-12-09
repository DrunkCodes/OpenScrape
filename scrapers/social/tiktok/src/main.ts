import { Actor, log } from 'apify';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { LogMessages } from './utils/actorLog.js';
import { TikTokClient } from './utils/tiktokClient.js';
import { pushDataAndCharge, DEFAULT_PPE_EVENT_NAME } from './utils/ppeCharge.js';
import { stickyProxyUrl, readProxyEnv, buildProxyUrl } from './utils/proxy.js';

await Actor.init();

const input = (await Actor.getInput<ActorInput>()) ?? {
    enableVideoKeyword: true,
    videoKeywords: ['cooking', 'gym tips'],
    videoMaxResults: 20,
    videoKeywordFetchEngagement: true,
};

// Region + residential routing are decided by the Actor (not shown in the input UI).
const region = (process.env.TIKTOK_REGION || input.region || 'US').toString().toUpperCase();
const proxyCountry = region === 'UK' ? 'GB' : region;

const proxyConfiguration = await Actor.createProxyConfiguration({
    useApifyProxy: true,
    apifyProxyGroups: ['RESIDENTIAL'],
    apifyProxyCountry: proxyCountry,
});

// Prefer Apify proxy when configured; sticky env proxy used as fallback in local/custom setups
const envProxy = readProxyEnv();
let stickyEnv: string | undefined;
if (envProxy) {
    envProxy.country = proxyCountry.toLowerCase();
    stickyEnv = stickyProxyUrl(envProxy, 'tiktok_session');
}

const client = new TikTokClient({
    getProxyUrl: async () => {
        const apifyUrl = await proxyConfiguration?.newUrl();
        if (apifyUrl) return apifyUrl;
        if (envProxy) return buildProxyUrl(envProxy, `rot_${Date.now().toString(36)}`);
        return stickyEnv;
    },
    stickyProxyUrl: stickyEnv && !proxyConfiguration ? stickyEnv : undefined,
    region,
    // Client internals stay silent unless TIKTOK_DEBUG=1
    log:
        process.env.TIKTOK_DEBUG === '1'
            ? (message) => log.info(message)
            : () => undefined,
});

// PPE: monetization events must be defined in Apify Console with matching names.
// Default event charged per dataset row: `result` (override with TIKTOK_PPE_EVENT_NAME).
try {
    if (Actor.getChargingManager().getPricingInfo().isPayPerEvent) {
        log.info(
            `Pay-per-event enabled — charging event "${process.env.TIKTOK_PPE_EVENT_NAME || DEFAULT_PPE_EVENT_NAME}" per result`,
        );
    }
} catch {
    /* local / non-PPE */
}

const result = await runActor(
    input,
    client,
    /**
     * Stream one row + charge PPE event per item.
     * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
     * @see https://docs.apify.com/actors/publishing/monetize/pay-per-event#respect-user-spending-limits
     */
    async (record: DatasetRecord) => pushDataAndCharge(record),
    {
        info: (msg) => log.info(msg),
        warning: (msg) => log.warning(msg),
        error: (msg) => log.error(msg),
    },
);

// Finish gracefully so remaining workers see the stop flag and no further charges occur
if (result.spendingLimitReached) {
    await Actor.exit(LogMessages.spendingLimitExit);
} else {
    await Actor.exit();
}
