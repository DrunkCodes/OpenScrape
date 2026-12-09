import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import { runActor } from './runner.js';
import type { ActorInput, LawyerRecord } from './types.js';
import { HttpClient } from './utils/client.js';
import { ProxyManager } from './utils/proxy.js';
import { readProxyEnv, describeProxyRouting } from './utils/envProxy.js';
import { sendWebhook } from './utils/webhook.js';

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

const rawInput =
    (await Actor.getInput<ActorInput>()) ??
    ({
        enableSearch: true,
        searchTasks: [
            { practiceArea: 'personal-injury', location: 'Austin, TX' },
            { practiceArea: 'family-law', location: 'Dallas, TX' },
        ],
        enableLeadDetails: true,
    } satisfies ActorInput);

// Proxy: the owner-configured residential pool (env vars) is preferred —
// it is the proven-reliable path for this source. The Apify platform proxy is
// used when no owner pool is configured. Neither path ever logs proxy URLs —
// they embed credentials.
let platformProxy: Awaited<ReturnType<typeof Actor.createProxyConfiguration>> | undefined;
let proxyManager: ProxyManager | undefined;

const envConfig = readProxyEnv();
const ownerConfigured = Boolean(envConfig?.host && envConfig?.port && envConfig?.username && envConfig?.password);

if (ownerConfigured) {
    proxyManager = new ProxyManager(envConfig!);
    log.info(describeProxyRouting(envConfig!));
} else {
    try {
        platformProxy = await Actor.createProxyConfiguration({
            ...rawInput.proxyConfiguration,
            apifyProxyGroups: rawInput.proxyConfiguration?.apifyProxyGroups?.length
                ? rawInput.proxyConfiguration.apifyProxyGroups
                : ['RESIDENTIAL'],
            apifyProxyCountry: rawInput.proxyConfiguration?.apifyProxyCountry ?? 'US',
        });
    } catch {
        platformProxy = undefined;
    }

    if (platformProxy) {
        log.info('Proxy connection ready.');
    } else {
        log.warning('No proxy configured — collection may be unreliable.');
    }
}

// One sticky browsing identity per run: every request uses the SAME proxy
// session (same exit IP) and the SAME cookie jar; only a challenge rotates
// the session for a fresh IP. Session ids are never logged, never exported.
const newSessionId = (): string =>
    `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

let runSession = proxyManager?.generateSessionId() ?? newSessionId();

const client = new HttpClient({
    getProxyUrl: async () => {
        // Sticky sessions on BOTH proxy sources: the platform proxy keys the
        // exit address to the session id, and the owner pool does the same
        // through its own session token. A new address is minted only when a
        // response is challenged — never per request.
        if (platformProxy) return (await platformProxy.newUrl(runSession)) || undefined;
        if (proxyManager) return proxyManager.buildProxyUrl(runSession);
        return undefined;
    },
    rotateSession: () => {
        runSession = newSessionId();
    },
    // Deliberately off on the platform: the container's own address is never a
    // viable route, so abandoning the proxy mid-run would strand every
    // remaining task. Rotation is the cure for a burned session.
    directFallback: false,
    log: (message) => log.info(message),
});

const summary = await runActor(
    rawInput,
    { client, proxyManager },
    async (record: LawyerRecord) => {
        const ok = await pushDataAndCharge(record);
        if (ok && rawInput.webhookUrl) {
            await sendWebhook(record, rawInput.webhookUrl, rawInput.webhookFormat ?? 'json', (m) => log.warning(m));
        }
        return ok;
    },
    {
        info: (msg) => log.info(msg),
        warning: (msg) => log.warning(msg),
        error: (msg) => log.error(msg),
    },
);

await Actor.setValue('OUTPUT', summary);

const paywall = summary.paywall;
log.info(
    `Done. Exported ${summary.totalPushed} lawyer(s).` +
        (summary.spendingLimitReached ? ' (spending limit reached)' : '') +
        (paywall?.limited ? ' (free-tier cap applied)' : '') +
        (paywall?.blocked ? ' (free-tier blocked)' : ''),
);

if (paywall?.blocked) {
    log.info('Upgrade to a paid Apify plan to access the data.');
    await Actor.exit(
        'This Actor requires a paid Apify plan. Free accounts cannot access the data — upgrade to run it.',
    );
} else if (paywall?.limited) {
    await Actor.exit(
        'Free tier limit reached — results were capped. Upgrade to a paid Apify plan for full, unlimited data.',
    );
} else if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
