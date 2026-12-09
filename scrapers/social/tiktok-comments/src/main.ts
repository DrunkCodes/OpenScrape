import { Actor, log } from 'apify';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { LogMessages } from './utils/actorLog.js';
import { TikTokClient } from './utils/tiktokClient.js';
import { pushDataAndCharge, DEFAULT_PPE_EVENT_NAME } from './utils/ppeCharge.js';
import { stickyProxyUrl, readProxyEnv, buildProxyUrl } from './utils/proxy.js';

await Actor.init();

const input = (await Actor.getInput<ActorInput>()) ?? {
    enableComments: true,
    commentVideoUrls: ['https://www.tiktok.com/@tiktok/video/7623409201200598294'],
    commentsMaxResults: 30,
};

const region = (process.env.TIKTOK_REGION || input.region || 'US').toString().toUpperCase();
const proxyCountry = region === 'UK' ? 'GB' : region;

const proxyConfiguration = await Actor.createProxyConfiguration({
    useApifyProxy: true,
    apifyProxyGroups: ['RESIDENTIAL'],
    apifyProxyCountry: proxyCountry,
});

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
    log:
        process.env.TIKTOK_DEBUG === '1'
            ? (message) => log.info(message)
            : () => undefined,
});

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
    async (record: DatasetRecord) => pushDataAndCharge(record),
    {
        info: (msg) => log.info(msg),
        warning: (msg) => log.warning(msg),
        error: (msg) => log.error(msg),
    },
);

if (result.spendingLimitReached) {
    await Actor.exit(LogMessages.spendingLimitExit);
} else {
    await Actor.exit();
}
