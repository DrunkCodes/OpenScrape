import { gotScraping } from 'got-scraping';
import type { DatasetRecord, LaunchRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const launch = record as LaunchRecord;
    const makerName = launch.lead?.makerName ?? launch.authorName;
    const maker = [makerName, launch.lead?.makerHeadline].filter(Boolean).join(' • ');
    const topics = launch.topics.length ? `*Topics:* ${launch.topics.join(', ')}` : '';
    const email = launch.lead?.email ? `*Email:* ${launch.lead.email}` : '';
    const votes = launch.upvotes != null ? `*Upvotes:* ${launch.upvotes}` : '';
    const comments = launch.commentsCount != null ? `*Comments:* ${launch.commentsCount}` : '';
    const lines = [
        `:rocket: *${launch.productName ?? 'Launch'}*`,
        launch.tagline ?? '',
        topics,
        [votes, comments].filter(Boolean).join('  •  '),
        maker ? `*Maker:* ${maker}` : '',
        email,
        launch.websiteUrl ? `*Website:* ${launch.websiteUrl}` : '',
        launch.productUrl ? `<${launch.productUrl}|View on Product Hunt>` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

/** Best-effort webhook delivery — failures never stop the run or dataset writes. */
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
