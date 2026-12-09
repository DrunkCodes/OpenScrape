/**
 * Optional outbound webhook. New tweets are POSTed here in per-query batches as
 * they are found. Delivery is best-effort and STRICTLY non-fatal: every tweet is
 * already written to the dataset before any webhook attempt, so a webhook failure
 * never loses data — it is only recorded in the run summary.
 */

import axios from 'axios';
import type { CanonicalTweet, RetryOptions } from '../types.js';
import { withRetry } from '../utils/retry.js';

const WEBHOOK_TIMEOUT_MS = 30_000;

class WebhookError extends Error {
    constructor(
        message: string,
        public readonly status: number,
    ) {
        super(message);
        this.name = 'WebhookError';
    }
}

export interface WebhookMeta {
    runId: string | null;
    actorRunUrl: string | null;
}

export interface WebhookClient {
    /** POST one chunk of new tweets for a query. Resolves true when delivered. */
    postChunk(query: string, tweets: CanonicalTweet[], chunkIndex: number): Promise<boolean>;
}

export function createWebhookClient(
    url: string,
    retry: RetryOptions,
    meta: WebhookMeta,
): WebhookClient {
    return {
        async postChunk(query, tweets, chunkIndex) {
            const payload = {
                type: 'x_keyword_monitor.new_tweets',
                query,
                count: tweets.length,
                chunkIndex,
                deliveredAt: new Date().toISOString(),
                runId: meta.runId,
                actorRunUrl: meta.actorRunUrl,
                tweets,
            };
            try {
                await withRetry(
                    async () => {
                        const res = await axios.post(url, payload, {
                            timeout: WEBHOOK_TIMEOUT_MS,
                            headers: { 'Content-Type': 'application/json' },
                            validateStatus: () => true,
                        });
                        if (res.status >= 200 && res.status < 300) return;
                        throw new WebhookError(`Webhook responded with status ${res.status}`, res.status);
                    },
                    retry,
                    // Retry transient failures (429 / 5xx / network); give up on 4xx.
                    (err) =>
                        err instanceof WebhookError ? err.status === 429 || err.status >= 500 : true,
                );
                return true;
            } catch {
                return false;
            }
        },
    };
}
