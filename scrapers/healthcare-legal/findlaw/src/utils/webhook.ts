import { gotScraping } from 'got-scraping';
import type { DatasetRecord, FindFirmRecord, FindLawyerRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    if (record.featureType === 'firm_search' || record.featureType === 'firm_profile') {
        const firm = record as FindFirmRecord;
        const lines = [
            `:office: *${firm.name ?? 'Law firm'}*`,
            `*Practice:* ${firm.mainPracticeArea ?? 'n/a'}  •  *Rating:* ${firm.rating ?? 'n/a'}`,
            firm.phone ? `*Phone:* ${firm.phone}` : '',
            firm.address ? firm.address : '',
            firm.url ? `<${firm.url}|View listing>` : '',
        ].filter(Boolean);
        return { text: lines.join('\n') };
    }

    const lawyer = record as FindLawyerRecord;
    const lines = [
        `:balance_scale: *${lawyer.name ?? 'Attorney'}*`,
        `*Firm:* ${lawyer.firmName ?? 'n/a'}  •  *Practice:* ${lawyer.mainPracticeArea ?? 'n/a'}`,
        lawyer.phone ? `*Phone:* ${lawyer.phone}` : '',
        lawyer.address ? lawyer.address : '',
        lawyer.url ? `<${lawyer.url}|View listing>` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

/** Best-effort webhook push — failures never stop the run or dataset writes. */
export async function sendWebhook(
    record: DatasetRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
): Promise<void> {
    if (!url) return;
    try {
        const json = format === 'slack' ? slackPayload(record) : record;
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
        log?.('Webhook delivery failed');
    }
}
