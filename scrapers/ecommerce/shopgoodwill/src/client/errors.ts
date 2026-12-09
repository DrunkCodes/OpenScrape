/**
 * Structured error for collection failures.
 * NEVER include the raw response body, full URL, or proxy details —
 * only the path's first segment is kept for routing decisions,
 * and nothing here is ever printed to user-facing logs unsanitized.
 */
export class SgwApiError extends Error {
    constructor(
        public readonly statusCode: number,
        public readonly path: string,
        reason: 'bad response' | 'unparseable response' = 'bad response',
    ) {
        super(`catalog error ${statusCode} (${reason})`);
        this.name = 'SgwApiError';
    }

    /** True if the failure is worth retrying (transient source issues). */
    get isRetryable(): boolean {
        return this.statusCode >= 500 || this.statusCode === 429 || this.statusCode === 403;
    }
}
