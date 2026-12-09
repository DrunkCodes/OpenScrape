import type { ActorInput, DatasetRecord, RunContext } from './types.js';
import { normalizeInput } from './normalizeInput.js';
import { runProfiles } from './features/profiles.js';
import type { WebSearchClient } from './discovery/sources/webSearch.js';
import type { LinkedInClient } from './utils/linkedinClient.js';
import type { SerpClient } from './utils/serp.js';

export function validateInput(input: ReturnType<typeof normalizeInput>): void {
    if (input.searchMode === 'url' && !input.profileUrls.length) {
        throw new Error('Search mode is URL but profile URLs/handles are empty.');
    }
    if (input.searchMode === 'keyword' && !input.keywords.length) {
        throw new Error('Search mode is keyword but keywords are empty.');
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: LinkedInClient,
    serp: SerpClient,
    pushData: (record: DatasetRecord) => Promise<void>,
    log: RunContext['log'],
    webSearch?: WebSearchClient,
): Promise<void> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    log.info(`Mode: ${input.searchMode === 'keyword' ? 'keyword search' : 'profile URLs'}`);

    const ctx: RunContext = { pushData, log, webSearch };
    await runProfiles(input, client, serp, ctx);
}