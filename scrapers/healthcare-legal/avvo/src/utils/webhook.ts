import { gotScraping } from 'got-scraping';
import type { LawyerRecord, WebhookFormat } from '../types.js';

/**
 * Webhook payloads carry only the documented output fields. Internal
 * origin/debug fields are stripped here so they can never reach an external
 * service, even if a caller passes an unprocessed record.
 */
function sanitize(record: LawyerRecord): LawyerRecord {
    const clean = { ...record } as Partial<LawyerRecord> & Record<string, unknown>;
    delete clean.source;
    delete clean.raw;
    delete clean.rawData;
    delete clean.debug;
    return clean as LawyerRecord;
}

function slackPayload(record: LawyerRecord): Record<string, unknown> {
    const lines = [
        `:balance_scale: *${record.name ?? 'Lawyer'}*`,
        `*Firm:* ${record.firmName ?? 'n/a'}  •  *Rating:* ${record.rating ?? 'n/a'}`,
        record.phone ? `*Phone:* ${record.phone}` : '',
        record.city || record.state ? `${record.city ?? ''}${record.city && record.state ? ', ' : ''}${record.state ?? ''}` : '',
        record.profileUrl ? `<${record.profileUrl}|View profile>` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

/** Best-effort webhook push — failures never stop the run or dataset writes. */
export async function sendWebhook(
    record: LawyerRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
): Promise<void> {
    if (!url) return;
    try {
        const json = format === 'slack' ? slackPayload(record) : sanitize(record);
        await gotScraping({
            url,
            method: 'POST',
            json,
            responseType: 'text',
            timeout: { request: 15_000 },
            retry: { limit: 1 },
            throwHttpErrors: false,
        });
    } catch {
        // Fixed user-facing sentence only — never forward the error object
        // (HTTP libraries embed full URLs in error messages).
        log?.('Webhook delivery failed');
    }
}
