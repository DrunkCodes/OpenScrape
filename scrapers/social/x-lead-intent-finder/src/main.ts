import { Actor, log } from 'apify';
import { DEFAULT_PPE_EVENT_NAME, isPayPerEventRun, pushDataAndCharge } from './utils/ppeCharge.js';
import {
    UPGRADE_MESSAGE,
    applyFreeTierLimits,
    resolvePaywall,
    type PaywallInfo,
} from './utils/paywall.js';
import { createApiClient } from './clients/apiClient.js';
import { runActor, validateInput } from './runner.js';
import { normalizeInput } from './normalizeInput.js';
import type { CursorBackend, CursorMap } from './cursor.js';
import type { ActorInput, DatasetRecord } from './types.js';

const CURSOR_STORE_KEY = 'LEAD_CURSORS';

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

const input =
    (await Actor.getInput<ActorInput>()) ??
    ({
        sourceSearch: true,
        searchQueries: ['best CRM for startups'],
        topicKeywords: ['CRM'],
    } satisfies ActorInput);

const client = createApiClient({
    maxRetries: input.maxRetries ?? 5,
    baseDelayMs: input.retryBaseDelayMs ?? 2_000,
    maxDelayMs: input.retryMaxDelayMs ?? 30_000,
});

// Free-tier paywall gate — runs after input validation, before any scrape work
// and before any per-result charging. Local / non-platform runs are never gated.
validateInput(normalizeInput(input));

const paywall: PaywallInfo = resolvePaywall();

if (paywall.detected && !paywall.isPaying) {
    if (paywall.blocked) {
        log.warning(UPGRADE_MESSAGE);
        try {
            await Actor.setValue('OUTPUT', {
                sourcesScanned: [],
                tweetsExamined: 0,
                leadsEmitted: 0,
                upstreamRequestCount: 0,
                errors: [],
                spendingLimitReached: false,
                paywall,
            });
        } catch (error) {
            log.warning(`Could not write run summary: ${error instanceof Error ? error.message : String(error)}`);
        }
        await Actor.exit(`${UPGRADE_MESSAGE} No results were produced for this run.`);
    }

    // "limit" mode: free users get a small sample instead of the full output.
    // Caps are applied to the raw input; runActor re-normalizes from it below.
    input.maxLeads = input.maxLeads ?? 0;
    input.mentionHandles = input.mentionHandles ?? [];
    input.targetTweetsOrAccounts = input.targetTweetsOrAccounts ?? [];
    input.listIds = input.listIds ?? [];
    input.communityIds = input.communityIds ?? [];
    input.timelineHandles = input.timelineHandles ?? [];
    applyFreeTierLimits(input);
    log.warning(
        `Free Apify plan detected — limited free sample: at most ` +
            `${process.env.FREE_TIER_MAX_ITEMS || '10'} lead(s). Upgrade to a paid Apify plan for the full output.`,
    );
} else {
    log.info(paywall.detected ? 'Paying user — full output.' : 'Local / non-platform run — paywall not applied.');
}

const cursorBackend: CursorBackend = {
    load: async () => (await Actor.getValue<CursorMap>(CURSOR_STORE_KEY)) ?? null,
    save: async (map) => {
        await Actor.setValue(CURSOR_STORE_KEY, map);
    },
};

const summary = await runActor(
    input,
    client,
    /**
     * Stream one row + charge PPE event per item.
     * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
     */
    async (record: DatasetRecord) => pushDataAndCharge(record),
    {
        info: (msg) => log.info(msg),
        warning: (msg) => log.warning(msg),
        error: (msg) => log.error(msg),
    },
    cursorBackend,
);

try {
    await Actor.setValue('OUTPUT', { ...summary, paywall });
} catch (error) {
    log.warning(`Could not write run summary: ${error instanceof Error ? error.message : String(error)}`);
}

if (summary.spendingLimitReached) {
    await Actor.exit('Spending limit for this run reached — finished gracefully.');
} else {
    await Actor.exit();
}