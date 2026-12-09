import { runJobs } from './features/jobs.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { normalizeInput } from './normalizeInput.js';
import type { ActorInput, DatasetRecord, NormalizedInput, RunContext } from './types.js';
import { LogMessages } from './utils/actorLog.js';
import type { GlassdoorClient } from './utils/glassdoorClient.js';
import { sendWebhook } from './utils/webhook.js';

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

export function validateInput(input: NormalizedInput): void {
    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: GlassdoorClient,
    pushData: (record: DatasetRecord) => Promise<void>,
    log: RunContext['log'],
): Promise<void> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const queries = input.jobKeywords.length ? input.jobKeywords : [''];
    log.info(LogMessages.runStart(queries.length, input.jobLocation));

    if (input.webhookUrl) {
        log.info(LogMessages.webhookEnabled(input.webhookFormat));
    }

    // Stream each record to the dataset (and optional webhook) as soon as it is ready — no in-memory buffer.
    const ctx: RunContext = {
        pushData: async (record) => {
            await pushData(record);
            if (input.webhookUrl) {
                await sendWebhook(record, input.webhookUrl, input.webhookFormat, log.warning);
            }
        },
        log,
    };

    await runJobs(input, client, ctx);

    if (input.enableScrapeByUrl && input.scrapeUrls.length) {
        await runScrapeByUrl(input, client, ctx);
    }
}