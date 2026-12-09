import { DepopApiError } from './depopClient.js';

/**
 * User-safe error text — never exposes URLs, hosts, headers or internals.
 * This is the single choke point for error messages that reach logs.
 */
export function safeErrorMessage(error: unknown): string {
    if (error instanceof DepopApiError) {
        if (error.statusCode === 404) return 'The requested item could not be found.';
        if (error.statusCode === 429) return 'Temporarily rate limited. Retrying shortly.';
        if (error.statusCode === 403) return 'Access was limited for this request. Retrying shortly.';
        if (error.statusCode && error.statusCode >= 500) return 'The source is temporarily unavailable.';
        return 'The request could not be completed.';
    }

    if (error instanceof Error) {
        const message = error.message.toLowerCase();
        if (message.includes('timeout')) return 'The request timed out. Retrying shortly.';
        if (message.includes('proxy')) return 'Connection routing issue. Check the connection settings.';
        if (message.includes('spending limit')) return 'Spending limit for this run was reached.';

        // Class name only — never the raw message, which can contain URLs or credentials.
        if (/^[A-Za-z][A-Za-z0-9]{2,29}$/.test(error.name) && error.name !== 'Error') {
            return `Something went wrong while processing this item (${error.name}).`;
        }
    }

    return 'Something went wrong while processing this item.';
}

/** Sanitized text for a top-level run failure — never forward a raw error. */
export function safeFatalMessage(error: unknown): string {
    if (error instanceof Error && /spending limit/i.test(error.message)) {
        return 'Spending limit for this run was reached — finished gracefully.';
    }
    return 'The run stopped early because live data could not be reached. Please try again.';
}
