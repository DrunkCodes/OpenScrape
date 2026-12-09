import type { LeadRecord, NormalizedInput, RunContext } from './types.js';
import { AuthorEnricher, authorPassesGates } from './enrich.js';
import { sendWebhook } from './webhook.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';

export interface LeadSinkDeps {
    ctx: RunContext;
    input: NormalizedInput;
    enricher: AuthorEnricher;
}

/**
 * Central place every qualified lead flows through: applies author enrichment
 * and account gates, streams the lead to the dataset, fires the optional
 * webhook, and enforces the maxLeads / PPE spend caps.
 */
export class LeadSink {
    private accepted = 0;
    private budgetExhausted = false;
    private readonly needsEnrichment: boolean;

    constructor(private readonly deps: LeadSinkDeps) {
        const { input } = deps;
        this.needsEnrichment = input.enrichAuthor || input.minAccountAgeDays > 0 || input.minKarma > 0;
    }

    get count(): number {
        return this.accepted;
    }

    get spendingLimitReached(): boolean {
        return this.budgetExhausted;
    }

    get reachedLimit(): boolean {
        if (this.budgetExhausted) return true;
        return this.deps.input.maxLeads > 0 && this.accepted >= this.deps.input.maxLeads;
    }

    /**
     * Process a scored lead. Returns false when the run should stop (maxLeads or PPE budget),
     * true when the lead was accepted (or skipped by a gate without stopping the run).
     * Note: gate skips return false in this codebase historically meant "not accepted";
     * search/scan only count when accept returns true. We keep that: true = lead written.
     */
    async accept(lead: LeadRecord): Promise<boolean> {
        if (this.reachedLimit) return false;
        const { ctx, input, enricher } = this.deps;

        if (this.needsEnrichment) {
            const profile = await enricher.getProfile(lead.author);
            if (!authorPassesGates(profile, input)) return false;
            if (input.enrichAuthor) lead.authorProfile = profile;
        }

        try {
            const keepGoing = await ctx.pushData(lead);
            this.accepted += 1;

            if (input.webhookUrl) {
                await sendWebhook(lead, input.webhookUrl, input.webhookFormat, ctx.log.info);
            }

            if (keepGoing === false) {
                this.budgetExhausted = true;
                ctx.log.info('User spending limit reached — stopping further lead collection.');
            }
            // Return true so callers count this lead as accepted; they also check reachedLimit.
            return true;
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) {
                this.budgetExhausted = true;
                ctx.log.info('User spending limit reached — stopping further lead collection.');
                return false;
            }
            throw error;
        }
    }
}
