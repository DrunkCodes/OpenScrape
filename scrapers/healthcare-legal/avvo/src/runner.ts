/**
 * Runner orchestrator: input validation, paywall gating, search + lead
 * details, deduplication, and streaming pushes.
 */

import { normalizeInput } from './normalizeInput.js';
import type { ActorInput, LawyerRecord, RunSummary } from './types.js';
import type { HttpClient } from './utils/client.js';
import { enrichWithLeadDetails } from './utils/leadDetails.js';
import { applyFreeTier } from './utils/paywall.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { ensureWarmSession, runSearchTask } from './utils/search.js';

export function getEnabledFeatures(input: ReturnType<typeof normalizeInput>): string[] {
    const features: string[] = [];
    if (input.enableSearch && input.searchTasks.length) features.push('search');
    if (input.enableProfileUrls && input.profileUrls.length) features.push('profile_urls');
    if (input.enableLeadDetails) features.push('lead_details');
    return features;
}

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

export function validateInput(input: ReturnType<typeof normalizeInput>): void {
    const hasWork =
        (input.enableSearch && input.searchTasks.length > 0) ||
        (input.enableProfileUrls && input.profileUrls.length > 0);
    if (!hasWork) {
        throw new Error(
            'Nothing to collect. Add at least one practice area + location pair, or enable Lawyer Profiles by URL and paste profile URLs.',
        );
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export interface RunActorDeps {
    client: HttpClient;
    proxyManager?: import('./utils/proxy.js').ProxyManager;
}

/**
 * Run the actor: stream each row to the dataset as it is finalized, respect
 * the global item budget, and never filter rows by lead completeness.
 */
export async function runActor(
    rawInput: ActorInput,
    deps: RunActorDeps,
    pushData: (record: LawyerRecord) => Promise<boolean>,
    log: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    },
): Promise<RunSummary> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // Apify Store free-tier gate: cap (or block) non-paying users before any work.
    const paywall = applyFreeTier(input.maxItems);
    if (paywall.blocked) {
        log.warning(
            'This Actor requires a paid Apify plan. No data was exported — free accounts cannot run it. ' +
                'Upgrade your Apify plan to access the data.',
        );
        return {
            features: getEnabledFeatures(input),
            searchTasks: input.searchTasks.length,
            profileUrls: input.profileUrls.length,
            totalPushed: 0,
            withPhone: 0,
            withEmail: 0,
            withWebsite: 0,
            spendingLimitReached: false,
            errors: [],
            paywall: {
                detected: paywall.detected,
                isPaying: paywall.isPaying,
                pricingTier: paywall.pricingTier,
                limited: false,
                blocked: true,
                freeTierMaxItems: paywall.freeTierMaxItems,
            },
        };
    }

    if (paywall.detected && paywall.isPaying) {
        log.info('Paying user — full output.');
    } else if (paywall.limited) {
        log.warning(
            'Free tier active — results are capped at ' + paywall.freeTierMaxItems +
                ' per run. Upgrade to a paid Apify plan to get full, unlimited data.',
        );
    }

    const maxItems = paywall.effectiveMaxItems;
    const enabled = getEnabledFeatures(input);
    log.info(`Enabled features: ${enabled.join(', ')}`);
    log.info(`Max items: ${maxItems}`);

    let pushed = 0;
    let spendingLimitReached = false;
    const errors: string[] = [];
    const seen = new Set<string>();
    const stats = { phone: 0, email: 0, website: 0 };
    let budgetHit = false;

    const emit = async (row: LawyerRecord): Promise<boolean> => {
        if (spendingLimitReached || budgetHit) return false;

        const dedupeKey = (row.profileUrl || row.name || '').toLowerCase();
        if (dedupeKey && seen.has(dedupeKey)) return true; // silently skip dupes
        if (pushed >= maxItems) {
            budgetHit = true;
            return false;
        }
        if (dedupeKey) seen.add(dedupeKey);

        // Outcomes only: never export internal origin fields.
        const clean = { ...row } as Partial<LawyerRecord>;
        delete clean.source;

        const ok = await pushData(clean as LawyerRecord);
        if (!ok) {
            spendingLimitReached = true;
            log.info('User spending limit reached — stopping further collection to avoid unpaid work.');
            return false;
        }

        pushed += 1;
        if (row.phone) stats.phone += 1;
        if (row.email) stats.email += 1;
        if (row.website) stats.website += 1;
        return true;
    };

    /**
     * Finalize a batch of rows and stream each one to the dataset.
     * With lead details ON, rows are enriched first — every row is still
     * emitted; enrichment is additive, never a filter.
     */
    const finalizeRows = async (rows: LawyerRecord[], featureType: LawyerRecord['featureType']): Promise<void> => {
        if (!rows.length) return;

        const tagged = rows.map((row) => ({ ...row, featureType }));

        if (!input.enableLeadDetails) {
            for (const row of tagged) {
                if (!(await emit(row))) return;
            }
            return;
        }

        await enrichWithLeadDetails(tagged, deps.client, {
            crawlFirmSites: input.crawlFirmSites,
            onRecord: async (row) => {
                await emit(row);
            },
        });
    };

    try {
        // ── Search tasks ──
        if (input.enableSearch && input.searchTasks.length) {
            // Outcome-only health line: tells an operator at a glance whether the
            // run's connection was ready or had to be refreshed, with no detail
            // about the route, its addresses, or how collection works.
            const preflight = await ensureWarmSession(deps.client);
            if (preflight.success && !preflight.challenged) {
                log.info('Connection preflight: ready.');
            } else if (preflight.success) {
                log.info('Connection preflight: ready after refreshing.');
            } else {
                log.warning(
                    'Connection preflight: challenged — collection will keep refreshing the connection.',
                );
            }

            let taskIndex = 0;
            for (const task of input.searchTasks) {
                if (spendingLimitReached || budgetHit || pushed >= maxItems) break;
                taskIndex += 1;

                const perTask = Math.max(1, Math.min(task.lawyersPerTask ?? input.lawyersPerTask, maxItems - pushed, maxItems));
                log.info(`Search ${taskIndex}/${input.searchTasks.length}: ${task.practiceArea} — ${task.location}`);

                const found = await runSearchTask(input, deps.client, {
                    practiceArea: task.practiceArea,
                    location: task.location,
                    target: perTask,
                    canContinue: () => !spendingLimitReached && !budgetHit && pushed < maxItems,
                    // Pipelined: each page batch is enriched while the next
                    // page is being collected (same model as Google Maps).
                    onPage: async (batch) => {
                        await finalizeRows(batch, 'search');
                        return !spendingLimitReached && !budgetHit;
                    },
                });

                if (found === 0) {
                    log.warning(
                        `No results for ${task.practiceArea} in ${task.location}. Check the practice area slug and the city/state spelling.`,
                    );
                }
            }
        }

        // ── Profile URLs ──
        if (input.enableProfileUrls && input.profileUrls.length && !budgetHit && !spendingLimitReached) {
            const rows: LawyerRecord[] = input.profileUrls.map((url) => ({
                featureType: 'scrape_by_url' as const,
                type: 'attorney' as const,
                name: null,
                profileUrl: url,
                searchPracticeArea: null,
                searchLocation: null,
                scrapedAt: new Date().toISOString(),
                enriched: false,
                source: url,
            }));
            await finalizeRows(rows, 'scrape_by_url');
        }
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info('User spending limit reached — run finished gracefully.');
        } else {
            // Fixed user-facing sentence only — never forward the raw error.
            errors.push('A collection problem occurred and part of the run could not be completed.');
            log.error('A collection problem occurred and part of the run could not be completed.');
        }
    }

    log.info(`Run complete — ${pushed} record(s).`);

    return {
        features: enabled,
        searchTasks: input.searchTasks.length,
        profileUrls: input.profileUrls.length,
        totalPushed: pushed,
        withPhone: stats.phone,
        withEmail: stats.email,
        withWebsite: stats.website,
        spendingLimitReached,
        errors,
        paywall: {
            detected: paywall.detected,
            isPaying: paywall.isPaying,
            pricingTier: paywall.pricingTier,
            limited: paywall.limited,
            blocked: false,
            freeTierMaxItems: paywall.freeTierMaxItems,
        },
    };
}
