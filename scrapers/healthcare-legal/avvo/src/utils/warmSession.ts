// ============================================================================
// Session Warmup - establish a healthy browsing identity before collection
// ============================================================================

import type { HttpClient } from './client.js';

export interface WarmupResult {
    /** A responsive connection was established. */
    success: boolean;
    /** The first attempts were refused and the connection had to be refreshed. */
    challenged: boolean;
}

/**
 * Internal infrastructure note (not user-facing): one light visit to establish
 * cookies and prove the current browsing identity is responsive.
 *
 * Uses the retrying path deliberately: if the identity minted for this run
 * happens to be challenged, the first real task must not inherit it. Refreshing
 * here costs one attempt and saves the whole first task.
 */
export async function warmSession(client: HttpClient): Promise<WarmupResult> {
    const retriesBefore = client.stats.retries;

    const result = await client.fetchWithRetry('https://www.avvo.com/', {
        timeout: 15_000,
        maxRetries: 3,
    });

    const success = result.statusCode === 200 && result.body.length > 1000;

    return { success, challenged: client.stats.retries > retriesBefore };
}
