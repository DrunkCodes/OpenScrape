import { Actor, log } from 'apify';
import {
    GATEWAY_COUNTRY_ORDER,
    getInitialGatewayCountry,
    isGatewayCountryCode,
    resolveGatewayLocale,
    type GatewayCountryCode,
} from './config/gatewayLocales.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { normalizeInput } from './normalizeInput.js';
import { runActor } from './runner.js';
import { YelpClient, type ProxyUrlFactory } from './utils/yelpClient.js';
import { readProxyEnv, type ProxyEnvConfig } from './utils/proxy.js';
import { pushDataAndCharge } from './utils/ppeCharge.js';

await Actor.init();

const rawInput = (await Actor.getInput<ActorInput>()) ?? {
    activeFeature: 'search',
    enableBusinessSearch: true,
    searchQueries: ['dentists :: Miami, FL'],
};

const input = normalizeInput(rawInput);
const dataLocale = input.locale ?? 'US';
const accessLocale = isGatewayCountryCode(input.accessLocale)
    ? (input.accessLocale as string)
    : getInitialGatewayCountry();

log.info(`Target locale: ${dataLocale}`);

// Local dev may supply proxy via env; on the platform we use the managed proxy.
const proxyConfig: ProxyEnvConfig | null = readProxyEnv();

// Build the platform proxy provider from the actor input (default: residential).
// The proxy country is matched to the active gateway for reliable access, so we
// create one country-targeted configuration per gateway up front.
const baseProxyInput = input.proxyConfiguration ?? {
    useApifyProxy: true,
    apifyProxyGroups: ['RESIDENTIAL'],
};

let proxyUrlFactory: ProxyUrlFactory | undefined;
if (baseProxyInput.useApifyProxy !== false) {
    const groups = baseProxyInput.apifyProxyGroups ?? ['RESIDENTIAL'];
    type ProxyCfg = NonNullable<Awaited<ReturnType<typeof Actor.createProxyConfiguration>>>;
    const configByCountry = new Map<string, ProxyCfg>();

    for (const country of GATEWAY_COUNTRY_ORDER) {
        const countryCode = resolveGatewayLocale(country).apifyProxyCountry;
        const cfg = await Actor.createProxyConfiguration({
            useApifyProxy: true,
            apifyProxyGroups: groups,
            countryCode,
        });
        if (cfg) configByCountry.set(country, cfg);
    }

    const fallbackCfg = configByCountry.values().next().value;
    if (fallbackCfg) {
        proxyUrlFactory = async (country: GatewayCountryCode, sessionId: string) => {
            const cfg = configByCountry.get(country) ?? fallbackCfg;
            const url = await cfg.newUrl(sessionId);
            if (!url) throw new Error('Proxy URL unavailable.');
            return url;
        };
    }
}

if (!proxyUrlFactory && !proxyConfig) {
    log.warning('No proxy configured — enable proxy in the actor input for reliable results.');
}

const client = new YelpClient({
    locale: dataLocale,
    accessLocale,
    proxyConfig,
    proxyUrlFactory,
    log: (msg) => log.info(msg),
});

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
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}
