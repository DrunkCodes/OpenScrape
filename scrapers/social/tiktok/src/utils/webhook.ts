import { gotScraping } from 'got-scraping';
import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const anyRec = record as unknown as Record<string, unknown>;
    const title =
        (anyRec.description as string) ||
        (anyRec.content as string) ||
        (anyRec.nickname as string) ||
        (anyRec.uniqueId as string) ||
        (anyRec.name as string) ||
        (anyRec.title as string) ||
        'TikTok item';
    const url = (anyRec.url as string) || '';
    const plays = anyRec.playCount != null ? `plays: ${anyRec.playCount}` : '';
    const lines = [
        `:musical_note: *${String(title).slice(0, 120)}*`,
        `*Type:* ${record.featureType}${plays ? `  •  ${plays}` : ''}`,
        url ? `<${url}|Open on TikTok>` : '',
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
        log?.(LogMessages.webhookFailed);
    }
}
