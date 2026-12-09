import type { ActorInput, DatasetRecord, RunContext } from './types.js';
import { normalizeInput } from './normalizeInput.js';
import { runJobs } from './features/jobs.js';
import type { LinkedInClient } from './utils/linkedinClient.js';
import { LogMessages } from './utils/actorLog.js';

export async function runActor(
    rawInput: ActorInput,
    client: LinkedInClient,
    pushData: (record: DatasetRecord) => Promise<void>,
    log: RunContext['log'],
): Promise<void> {
    const input = normalizeInput(rawInput);

    const queries = input.jobKeywords.length ? input.jobKeywords : [''];
    log.info(LogMessages.runStart(queries.length, input.jobLocation));

    const ctx: RunContext = { pushData, log };
    await runJobs(input, client, ctx);
}