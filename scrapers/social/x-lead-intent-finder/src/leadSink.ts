/**
 * Terminal stage for every candidate lead: author allow/deny + bot/protected gates,
 * optional enrichment, dataset write, webhook push, and maxLeads enforcement.
 */

import { AuthorEnricher, authorPassesGates } from './enrich.js';
import { sendWebhook } from './webhook.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import type { CanonicalUser, LeadRecord, NormalizedInput, RunContext } from './types.js';

function authorBlocked(username: string | null, author: CanonicalUser | null, input: NormalizedInput): boolean {
    if (!username || username === '[deleted]') return true;
    const lower = username.toLowerCase();
    if (input.authorDenylist.some((name) => name.toLowerCase() === lower)) return true;
    if (input.authorAllowlist.length && !input.authorAllowlist.some((name) => name.toLowerCase() === lower)) {
        return true;
    }
    if (author?.isProtected === true) return true;
    return false;
}

export interface LeadSinkOptions {
    ctx: RunContext;
    input: NormalizedInput;
    enricher: AuthorEnricher;
}

export class LeadSink {
    private readonly ctx: RunContext;
    private readonly input: NormalizedInput;
    private readonly enricher: AuthorEnricher;
    private readonly needsEnrichment: boolean;
    private pushed = 0;
    private budgetExhausted = false;

    constructor(options: LeadSinkOptions) {
        this.ctx = options.ctx;
        this.input = options.input;
        this.enricher = options.enricher;
        this.needsEnrichment =
            options.input.enrichAuthor ||
            options.input.minFollowers > 0 ||
            options.input.minAccountAgeDays > 0 ||
            options.input.mustBeVerified ||
            options.input.maxFollowingRatio > 0;
    }

    get count(): number {
        return this.pushed;
    }

    get spendingLimitReached(): boolean {
        return this.budgetExhausted;
    }

    get reachedLimit(): boolean {
        if (this.budgetExhausted) return true;
        return this.input.maxLeads > 0 && this.pushed >= this.input.maxLeads;
    }

    /**
     * Process a scored lead. Returns false when the run should stop (maxLeads or PPE budget),
     * true otherwise (including when the lead was skipped by a gate).
     */
    async accept(lead: LeadRecord, author: CanonicalUser | null): Promise<boolean> {
        if (this.reachedLimit) return false;

        if (authorBlocked(lead.authorUsername, author, this.input)) return true;

        if (this.needsEnrichment) {
            const profile = await this.enricher.getProfile(lead.authorUsername, author);
            if (!authorPassesGates(profile, this.input)) return true;
            if (this.input.enrichAuthor) lead.authorProfile = profile;
        }

        try {
            const keepGoing = await this.ctx.pushData(lead);
            await sendWebhook(lead, this.input.webhookUrl, this.input.webhookFormat, this.ctx.log.info);
            this.pushed++;
            if (keepGoing === false) {
                this.budgetExhausted = true;
                this.ctx.log.info(
                    'User spending limit reached — stopping further lead collection.',
                );
                return false;
            }
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) {
                this.budgetExhausted = true;
                this.ctx.log.info(
                    'User spending limit reached — stopping further lead collection.',
                );
                return false;
            }
            throw error;
        }

        return !this.reachedLimit;
    }
}
