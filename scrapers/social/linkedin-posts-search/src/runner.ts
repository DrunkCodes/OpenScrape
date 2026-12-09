import type { ActorInput, DatasetRecord, RunContext } from './types.js';
import { normalizeInput } from './normalizeInput.js';
import { runPosts } from './features/posts.js';
import type { LinkedInClient } from './utils/linkedinClient.js';
import type { SerpClient } from './utils/serp.js';
import { LogMessages } from './utils/actorLog.js';

export function validateInput(input: ReturnType<typeof normalizeInput>): void {
    if (input.postSearchMode === 'url' && !input.postUrls.length) {
        throw new Error('URL mode selected but post URLs are empty.');
    }
    if (input.postSearchMode === 'profile' && !input.activityProfiles.length) {
        throw new Error('Profile mode selected but profile URLs are empty.');
    }
    if (input.postSearchMode === 'keyword' && !input.postKeywords.length) {
        throw new Error('Keyword mode selected but keywords are empty.');
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: LinkedInClient,
    serp: SerpClient,
    pushData: (record: DatasetRecord) => Promise<void>,
    log: RunContext['log'],
): Promise<void> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    log.info(LogMessages.runMode(input.postSearchMode));

    const ctx: RunContext = { pushData, log };
    await runPosts(input, client, serp, ctx);
}