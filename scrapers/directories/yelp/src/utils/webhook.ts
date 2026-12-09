import { gotScraping } from 'got-scraping';
import type { DatasetRecord, WebhookFormat } from '../types.js';

/** Pull a human-friendly title from any record shape. */
function recordTitle(record: Record<string, unknown>): string {
    return (
        (record.businessName as string) ||
        (record.name as string) ||
        (record.title as string) ||
        'Record'
    );
}

/** Build a compact Slack message payload from a record. */
function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const r = record as unknown as Record<string, unknown>;
    const title = recordTitle(r);

    if (record.featureType === 'business_reviews') {
        const lines = [
            `:star: *Review* — ${title}`,
            `*Rating:* ${r.rating ?? 'n/a'}  •  *Author:* ${(r.author as { name?: string })?.name ?? 'Anonymous'}`,
            r.text ? `> ${String(r.text).slice(0, 280)}` : '',
            r.url ? `<${r.url}|View on Yelp>` : '',
        ].filter(Boolean);
        return { text: lines.join('\n') };
    }

    if (record.featureType === 'events') {
        const lines = [
            `:calendar: *${title}*`,
            r.date ? `*When:* ${r.date}` : '',
            (r.venue as { name?: string })?.name ? `*Venue:* ${(r.venue as { name?: string }).name}` : '',
            r.url ? `<${r.url}|View event>` : '',
        ].filter(Boolean);
        return { text: lines.join('\n') };
    }

    const lines = [
        `:round_pushpin: *${title}*`,
        `*Category:* ${(Array.isArray(r.categories) ? (r.categories as string[]).join(', ') : r.category) ?? 'n/a'}  •  *Rating:* ${r.rating ?? 'n/a'}`,
        r.phone ? `*Phone:* ${r.phone}` : '',
        r.website ? `*Website:* ${r.website}` : '',
        r.url ? `<${r.url}|View on Yelp>` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

/**
 * Best-effort webhook delivery. Every record is always saved to the dataset;
 * this is an ADDITIONAL real-time push. Failures never stop the run.
 */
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
        log?.('Webhook delivery failed for one record');
    }
}

/** Validate that a webhook URL is a usable http(s) endpoint. */
export function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}
