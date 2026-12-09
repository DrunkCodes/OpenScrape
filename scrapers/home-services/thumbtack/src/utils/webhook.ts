import { ProxyAgent, fetch as undiciFetch } from 'undici';
import type { DatasetRecord, WebhookFormat } from '../types.js';

/**
 * Slack-friendly summary. Only the record's own output fields are used — the
 * payload never carries source-side structures or connection details.
 */
function slackPayload(record: DatasetRecord): Record<string, unknown> {
    if (record.featureType === 'review') {
        const lines = [
            `:speech_balloon: *Review* — ${record.proName ?? 'Pro'}`,
            `*Author:* ${record.authorName ?? 'Anonymous'}  •  *Rating:* ${record.rating ?? 'n/a'}`,
            record.text ? `> ${record.text.slice(0, 280)}` : '',
            record.profileUrl ? `<${record.profileUrl}|View profile>` : '',
        ].filter(Boolean);
        return { text: lines.join('\n') };
    }

    const lines = [
        `:wrench: *${record.name ?? 'Pro'}*`,
        `*Service:* ${record.category ?? 'n/a'}  •  *Rating:* ${record.rating ?? 'n/a'} (${record.reviewCount ?? 0} review(s))`,
        record.startingPrice != null ? `*Starting price:* ${record.startingPrice}` : '',
        record.location ? `*Location:* ${record.location}` : '',
        record.services?.length ? `*Services:* ${record.services.slice(0, 4).join(', ')}` : '',
        record.profileUrl ? `<${record.profileUrl}|View profile>` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

/**
 * Best-effort webhook push — failures never stop the run or dataset writes.
 * Returns false when delivery failed so the caller can count it.
 */
export async function sendWebhook(
    record: DatasetRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
    getProxyUrl?: () => Promise<string | undefined>,
): Promise<boolean> {
    if (!url) return true;
    try {
        const dispatcher = getProxyUrl
            ? await getProxyUrl()
                  .then((proxyUrl) => (proxyUrl ? new ProxyAgent(proxyUrl) : undefined))
                  .catch(() => undefined)
            : undefined;

        const json = format === 'slack' ? slackPayload(record) : record;
        const response = await undiciFetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(json),
            ...(dispatcher ? { dispatcher } : {}),
            signal: AbortSignal.timeout(15_000),
            redirect: 'follow',
        });

        const status = response.status ?? 0;
        if (status >= 400 || status === 0) {
            log?.('Webhook delivery failed (the receiving URL rejected the request).');
            return false;
        }
        return true;
    } catch {
        log?.('Webhook delivery failed (the receiving URL could not be reached).');
        return false;
    }
}
